/* estilo neovim — o "editor". Conteúdo vem dos blocos <script type="text/markdown"> do index.html. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = ms => new Promise(r => setTimeout(r, RM ? 0 : ms));
const SIGNCLS = { '+': 'a', '~': 'c', '-': 'd' };

/* ---------- conteúdo ---------- */
const FILES = {};
document.querySelectorAll('script[type="text/markdown"]').forEach(s => {
  const signs = {};
  (s.dataset.signs || '').split(/\s+/).forEach(t => { const m = t.match(/^(\d+)([+~-])$/); if (m) signs[+m[1] - 1] = m[2]; });
  FILES[s.dataset.path] = { lines: s.textContent.replace(/^\n/, '').replace(/\s+$/, '').split('\n'), signs };
});
const PATHS = Object.keys(FILES).sort((a, b) => (b.includes('/') - a.includes('/')) || a.localeCompare(b));
const SESSIONS = JSON.parse($('#sessions').textContent);
const THEMES = ['everblush', 'gruvbox', 'tokyonight', 'catppuccin', 'rosepine-dawn'];
const REPO = 'Jose-Francisco-Mariano-Dos-Santos/Jose-Francisco-Mariano-Dos-Santos.github.io';

const S = { tabs: [], active: null, cur: {}, rnu: false, theme: 'everblush', mode: 'NORMAL', pending: '', search: '', vars: { gitdate: 'consultando o GitHub…' } };
const E = {
  tabs: $('#tabs'), tree: $('#tree'), buf: $('#buf'), term: $('#term'), termOut: $('#term-out'), termTitle: $('#term-title'),
  st: $('#st'), mode: $('#st-mode'), file: $('#st-file'), diff: $('#st-diff'), theme: $('#st-theme'), pos: $('#st-pos'),
  cmd: $('#cmd'), cmdp: $('#cmd-p'), cmdi: $('#cmd-i'), msg: $('#cmd-msg'), wild: $('#wild'), wk: $('#wk'),
  pick: $('#pick'), dash: $('#dash'), notify: $('#notify')
};
let rows = [];

/* ---------- markdown → linha colorida ---------- */
const fill = s => s.replace(/\{(\w+)\}/g, (m, k) => (k in S.vars ? S.vars[k] : m));
function inline(s) { // s já escapado
  s = s.replace(/\[\[(#[0-9a-fA-F]{6})\]\]/g, '<span class="sw" style="background:$1" aria-hidden="true"></span>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  s = s.replace(/\[([^\]]+)\]\(([^)\s][^)]*)\)/g, (m, t, u) => u.startsWith(':')
    ? `<a href="#" data-cmd="${u.slice(1)}">${t}</a>`
    : `<a href="${u}" target="_blank" rel="noopener">${t}</a>`);
  return s;
}
function lineHTML(raw, st) {
  let vt = '';
  const k = raw.indexOf(' %% ');
  if (k >= 0 && !st.code) { vt = raw.slice(k + 4); raw = raw.slice(0, k); }
  let h;
  if (raw.startsWith('```')) { st.code = !st.code; h = `<span class="mk">${esc(raw)}</span>`; }
  else if (st.code) h = `<span class="cd">${esc(raw)}</span>`;
  else if (/^#{1,3} /.test(raw)) {
    const n = raw.match(/^#+/)[0].length;
    let body = raw.slice(n + 1), right = '';
    const j = body.indexOf(' :: ');
    if (j >= 0) { right = body.slice(j + 4); body = body.slice(0, j); }
    h = `<span class="mk">${'#'.repeat(n)} </span><span class="h${n}" role="heading" aria-level="${n}">${inline(esc(body))}</span>`;
    if (right) h = `<span class="row"><span>${h}</span><span class="k">${inline(esc(right))}</span></span>`;
  }
  else if (raw.startsWith('<!--')) h = `<span class="cm">${esc(raw)}</span>`;
  else if (raw.startsWith('> ')) h = `<span class="mk">&gt; </span><span class="q">${inline(esc(raw.slice(2)))}</span>`;
  else if (/^\s*- /.test(raw)) { const m = raw.match(/^(\s*)- /); h = `${m[1]}<span class="mk">- </span>${inline(esc(raw.slice(m[0].length)))}`; }
  else h = inline(esc(raw));
  if (vt) h += `<span class="vt" data-vt="${esc(vt)}">  ■ ${esc(fill(vt))}</span>`;
  return h || ' ';
}

/* ---------- buffer, cursor, números ---------- */
function renderBuffer() {
  const f = FILES[S.active], st = { code: false }, frag = document.createDocumentFragment();
  rows = f.lines.map((raw, i) => {
    const d = document.createElement('div');
    const sg = f.signs[i] || '';
    d.className = 'ln'; d.dataset.i = i;
    d.innerHTML = `<span class="sg ${SIGNCLS[sg] || ''}" aria-hidden="true">${sg}</span><span class="nr" aria-hidden="true"></span><span class="tx">${lineHTML(raw, st)}</span>`;
    frag.appendChild(d);
    return d;
  });
  for (let k = 0; k < 8; k++) {
    const d = document.createElement('div');
    d.className = 'ln tl'; d.setAttribute('aria-hidden', 'true');
    d.innerHTML = '<span class="sg"></span><span class="nr">~</span><span class="tx"></span>';
    frag.appendChild(d);
  }
  E.buf.replaceChildren(frag);
  E.buf.scrollTop = 0;
  markSearch();
  setCursor(S.cur[S.active] || 0);
}
function setCursor(i) {
  if (!rows.length) return;
  i = Math.max(0, Math.min(rows.length - 1, i));
  const old = rows[S.cur[S.active]];
  if (old) old.classList.remove('cl');
  S.cur[S.active] = i;
  rows[i].classList.add('cl');
  numbers();
  rows[i].scrollIntoView({ block: 'nearest' });
  status();
}
function numbers() {
  const c = S.cur[S.active];
  rows.forEach((r, i) => { r.children[1].textContent = S.rnu && i !== c ? Math.abs(i - c) : i + 1; });
}

/* ---------- statusline, mensagens, notificações ---------- */
function setMode(m) { S.mode = m; status(); }
function status() {
  E.st.dataset.mode = S.mode; E.mode.textContent = S.mode;
  E.file.textContent = S.active || '[painel]';
  E.theme.textContent = S.theme;
  if (!S.active || !rows.length) { E.diff.innerHTML = ''; E.pos.textContent = '0:0  All'; return; }
  const cnt = { '+': 0, '~': 0, '-': 0 };
  Object.values(FILES[S.active].signs).forEach(s => cnt[s]++);
  E.diff.innerHTML = Object.keys(cnt).filter(k => cnt[k]).map(k => `<span class="${SIGNCLS[k]}">${k}${cnt[k]}</span>`).join('');
  const i = S.cur[S.active] || 0, n = rows.length;
  E.pos.textContent = `${i + 1}:1  ${n === 1 ? 'All' : i === 0 ? 'Top' : i === n - 1 ? 'Bot' : Math.round(i / (n - 1) * 100) + '%'}`;
}
function msg(t, cls = '') { E.msg.className = cls; E.msg.textContent = t; }
const err = t => msg(t, 'err');
function notify(t, lvl = 'info') {
  const d = document.createElement('div');
  d.className = 'toast ' + lvl; d.textContent = t;
  E.notify.appendChild(d);
  setTimeout(() => d.classList.add('out'), 2600);
  setTimeout(() => d.remove(), 3100);
}

/* ---------- abas e explorador ---------- */
function renderTabs() {
  E.tabs.innerHTML = S.tabs.map(p =>
    `<span class="tab${p === S.active ? ' on' : ''}" data-p="${esc(p)}">${esc(p.split('/').pop())}<button class="x" data-close="${esc(p)}" aria-label="fechar ${esc(p)}">×</button></span>`
  ).join('') + `<span class="sp"></span><span class="tabinfo">${S.tabs.length} buf</span>`;
}
let treeOpen = innerWidth > 820;
const folded = {};
function renderTree() {
  E.tree.hidden = !treeOpen;
  const dirs = {}, top = [];
  PATHS.forEach(p => { const k = p.indexOf('/'); if (k < 0) top.push(p); else (dirs[p.slice(0, k)] ||= []).push(p); });
  const item = (p, lvl) => `<div class="tr-f${p === S.active ? ' on' : ''}${S.tabs.includes(p) ? ' op' : ''}" data-p="${esc(p)}" role="treeitem" style="padding-left:${1.5 + lvl * 2}ch"><span class="ic">#</span> ${esc(p.split('/').pop())}</div>`;
  let h = '<div class="tr-h">~/estilo-neovim</div>';
  Object.keys(dirs).sort().forEach(d => {
    h += `<div class="tr-d" data-d="${esc(d)}" role="treeitem" aria-expanded="${!folded[d]}">${folded[d] ? '▸' : '▾'} ${esc(d)}/</div>`;
    if (!folded[d]) dirs[d].forEach(p => { h += item(p, 1); });
  });
  top.forEach(p => { h += item(p, 0); });
  E.tree.innerHTML = h;
}
function toggleTree() { treeOpen = !treeOpen; renderTree(); }

function open(p) {
  if (!FILES[p]) return err(`E32: arquivo não encontrado: ${p}`);
  hideDash();
  if (!S.tabs.includes(p)) S.tabs.push(p);
  S.active = p;
  renderTabs(); renderTree(); renderBuffer();
  history.replaceState(null, '', '#' + p);
}
function closeTab(p = S.active) {
  const k = S.tabs.indexOf(p);
  if (k < 0) return;
  S.tabs.splice(k, 1);
  if (p === S.active) S.active = S.tabs[Math.min(k, S.tabs.length - 1)] || null;
  renderTabs(); renderTree();
  if (S.active) renderBuffer();
  else { rows = []; E.buf.replaceChildren(); history.replaceState(null, '', location.pathname); showDash(); }
}
function cycleTab(d) {
  if (S.tabs.length < 2) return;
  const i = S.tabs.indexOf(S.active);
  open(S.tabs[(i + d + S.tabs.length) % S.tabs.length]);
}

/* ---------- temas ---------- */
function setTheme(t, quiet) {
  if (!THEMES.includes(t)) return err(`E185: tema não encontrado: ${t}`);
  S.theme = t;
  document.documentElement.dataset.theme = t;
  localStorage.setItem('nv-theme', t);
  status();
  if (!quiet) notify(`colorscheme ${t}`);
}

/* ---------- linha de comando ---------- */
let cmdKind = ':', wildList = null, wildIdx = -1;
const CMDS = ['edit', 'quit', 'qa', 'write', 'wq', 'colorscheme', 'set', 'terminal', 'Neotree', 'Telescope', 'help', 'Dashboard', 'nohlsearch', 'Lazy', 'checkhealth'];
function enterCmd(kind) {
  hideWK();
  cmdKind = kind;
  setMode(kind === ':' ? 'COMMAND' : 'BUSCA');
  E.cmd.classList.add('on');
  E.cmdp.textContent = kind;
  E.cmdi.value = '';
  E.cmdi.focus();
}
function exitCmd() {
  E.cmd.classList.remove('on');
  E.cmdp.textContent = '';
  E.cmdi.value = '';
  E.cmdi.blur();
  wildList = null; E.wild.hidden = true;
  setMode('NORMAL');
}
E.cmdi.addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Escape') { e.preventDefault(); exitCmd(); msg(''); }
  else if (e.key === 'Enter') { e.preventDefault(); const v = E.cmdi.value, k = cmdKind; exitCmd(); msg(''); k === ':' ? run(v) : search(v); }
  else if (e.key === 'Tab') { e.preventDefault(); complete(e.shiftKey ? -1 : 1); }
  else if (e.key === 'Backspace' && !E.cmdi.value) { e.preventDefault(); exitCmd(); }
  else { wildList = null; E.wild.hidden = true; }
});
E.cmdi.addEventListener('blur', () => { if (E.cmd.classList.contains('on')) setTimeout(() => { if (document.activeElement !== E.cmdi && E.cmd.classList.contains('on')) exitCmd(); }, 0); });
function candidates(v) {
  const m = v.match(/^(\S*)\s+(.*)$/);
  if (!m) return CMDS.filter(c => c.startsWith(v));
  const [, c, a] = m;
  let pool = [];
  if (/^(e|edit|h|help)$/.test(c)) pool = PATHS;
  else if (/^colo(rscheme)?$/.test(c)) pool = THEMES;
  else if (/^term(inal)?$/.test(c)) pool = Object.keys(SESSIONS);
  else if (c === 'set') pool = ['relativenumber', 'norelativenumber', 'rnu', 'nornu'];
  return pool.filter(x => x.toLowerCase().includes(a.toLowerCase())).map(x => `${c} ${x}`);
}
function complete(dir) {
  if (!wildList) { wildList = candidates(E.cmdi.value); wildIdx = -1; }
  if (!wildList.length) return;
  wildIdx = (wildIdx + dir + wildList.length) % wildList.length;
  E.cmdi.value = wildList[wildIdx];
  E.wild.innerHTML = wildList.map((w, i) => `<span${i === wildIdx ? ' class="on"' : ''}>${esc(w.split(' ').pop())}</span>`).join('');
  E.wild.hidden = false;
}
function resolve(a) {
  a = a.replace(/^\.\//, '');
  return FILES[a] ? a : (PATHS.find(p => p.endsWith('/' + a) || p.split('/').pop().startsWith(a)) || PATHS.find(p => p.includes(a)));
}
function setOpt(a) {
  if (/^(rnu|relativenumber)$/.test(a)) S.rnu = true;
  else if (/^(nornu|norelativenumber|nu|number)$/.test(a)) S.rnu = false;
  else return err(`E518: opção desconhecida: ${a}`);
  numbers();
  msg(S.rnu ? '  relativenumber' : 'norelativenumber');
}
function goDash() { closeTerm(); S.tabs = []; S.active = null; rows = []; E.buf.replaceChildren(); renderTabs(); renderTree(); showDash(); }
function run(line) {
  line = line.trim();
  if (!line) return;
  const [c, ...rest] = line.split(/\s+/), a = rest.join(' ');
  if (/^\d+$/.test(c)) return setCursor(+c - 1);
  if (/^e(dit)?$/.test(c)) {
    if (!a) return err('E32: falta o nome do arquivo');
    const p = resolve(a);
    return p ? open(p) : err(`E32: arquivo não encontrado: ${a}`);
  }
  if (/^(q|quit|clo|close)!?$/.test(c)) {
    if (!E.term.hidden) return closeTerm();
    if (S.active) return closeTab();
    return notify('não dá pra sair do vim. (é só fechar a aba do navegador)', 'warn');
  }
  if (/^qa(ll)?!?$/.test(c)) return goDash();
  if (/^(w|write)$/.test(c)) return notify(`"${S.active || 'sem nome'}" gravado — de mentira, isto é um site`);
  if (/^(wq|x)$/.test(c)) { notify('gravado (de mentira)'); return run('q'); }
  if (/^colo(rscheme)?$/.test(c)) return a ? setTheme(a) : pickTheme();
  if (c === 'set') return setOpt(a);
  if (/^term(inal)?$/.test(c)) return openTerm(a || 'matrizes');
  if (/^(Neotree|NvimTreeToggle|Lex|Ex)$/.test(c)) return toggleTree();
  if (/^(Telescope|Files)$/.test(c)) return pickFile();
  if (/^h(elp)?$/.test(c)) return open((a && resolve(a)) || 'recursos/comandos.md');
  if (/^(Dashboard|Alpha|intro)$/.test(c)) return showDash();
  if (/^noh(lsearch)?$/.test(c)) { S.search = ''; return markSearch(); }
  if (c === 'Lazy') return notify('lazy.nvim: 0 plugins — tudo aqui foi escrito à mão');
  if (c === 'checkhealth') return notify(`checkhealth: ok · ${PATHS.length} arquivos · ${THEMES.length} temas · ${Object.keys(SESSIONS).length} gravações · 0 dependências`);
  err(`E492: não é um comando do editor: ${c}`);
}

/* ---------- busca ---------- */
function search(t) { if (!t) return; S.search = t.toLowerCase(); markSearch(); jump(1); }
function markSearch() { rows.forEach(r => r.classList.toggle('hit', !!S.search && r.children[2].textContent.toLowerCase().includes(S.search))); }
function jump(dir) {
  if (!S.search || !rows.length) return;
  const n = rows.length, c = S.cur[S.active];
  for (let k = 1; k <= n; k++) {
    const i = (((c + dir * k) % n) + n) % n;
    if (rows[i].classList.contains('hit')) { setCursor(i); return msg('/' + S.search); }
  }
  err(`E486: padrão não encontrado: ${S.search}`);
}

/* ---------- telescope ---------- */
const P = { open: false, items: [], list: [], sel: 0 };
const pInput = $('#pick-i'), pList = $('#pick-l'), pPrev = $('#pick-p'), pTitle = $('#pick-t'), pCount = $('#pick-c');
function picker(o) {
  hideWK();
  Object.assign(P, { open: true, sel: 0, onMove: null, onCancel: null }, o);
  pTitle.textContent = o.title;
  E.pick.hidden = false;
  pInput.value = '';
  setMode('INSERT');
  filter();
  pInput.focus();
}
// melhor alinhamento (programação dinâmica): bônus em início de palavra e letras seguidas
function fuzzy(q, s) {
  q = q.toLowerCase(); s = s.toLowerCase();
  const NO = -Infinity, bound = i => i === 0 || '/._- '.includes(s[i - 1]);
  let prev = Array.from(s, (c, i) => (c === q[0] ? 1 + (bound(i) ? 6 : 0) : NO));
  for (let j = 1; j < q.length; j++) {
    const cur = new Array(s.length).fill(NO);
    for (let i = j; i < s.length; i++) {
      if (s[i] !== q[j]) continue;
      let best = NO;
      for (let k = 0; k < i; k++) if (prev[k] > NO) best = Math.max(best, prev[k] + (k === i - 1 ? 4 : -0.05 * (i - k - 1)));
      if (best > NO) cur[i] = best + 1 + (bound(i) ? 6 : 0);
    }
    prev = cur;
  }
  const m = Math.max(...prev);
  return m > NO ? m : null;
}
function filter() {
  const q = pInput.value;
  P.list = P.items.map(it => ({ it, s: q ? fuzzy(q, it.label.replace(/\.md$/, '')) : 0 })).filter(x => x.s !== null).sort((a, b) => b.s - a.s).map(x => x.it);
  P.sel = 0;
  drawPick();
}
function drawPick() {
  pList.innerHTML = P.list.map((it, i) => `<div class="pi${i === P.sel ? ' on' : ''}" data-i="${i}">${esc(it.label)}</div>`).join('') || '<div class="pi none">nada encontrado</div>';
  pCount.textContent = `${P.list.length}/${P.items.length}`;
  const it = P.list[P.sel];
  pPrev.innerHTML = it && it.preview ? it.preview() : '';
  const el = pList.children[P.sel];
  if (el) el.scrollIntoView({ block: 'nearest' });
  if (it && P.onMove) P.onMove(it);
}
function closePick(cancel) {
  if (!P.open) return;
  P.open = false;
  E.pick.hidden = true;
  pInput.blur();
  setMode('NORMAL');
  if (cancel && P.onCancel) P.onCancel();
}
function choose() { const it = P.list[P.sel]; closePick(false); if (it) P.onPick(it); }
pInput.addEventListener('input', filter);
pInput.addEventListener('keydown', e => {
  e.stopPropagation();
  const mv = d => { if (P.list.length) { P.sel = (P.sel + d + P.list.length) % P.list.length; drawPick(); } };
  if (e.key === 'Escape') { e.preventDefault(); closePick(true); }
  else if (e.key === 'Enter') { e.preventDefault(); choose(); }
  else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n') || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); mv(1); }
  else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p') || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); mv(-1); }
});
pList.addEventListener('click', e => { const d = e.target.closest('.pi[data-i]'); if (d) { P.sel = +d.dataset.i; choose(); } });
E.pick.addEventListener('mousedown', e => { if (e.target === E.pick) closePick(true); });
function preview(p, max = 20) { const st = { code: false }; return FILES[p].lines.slice(0, max).map(l => `<div class="pl">${lineHTML(l, st)}</div>`).join(''); }
function pickFile() { picker({ title: 'arquivos', items: PATHS.map(p => ({ label: p, preview: () => preview(p) })), onPick: it => open(it.label) }); }
function pickTheme() {
  const orig = S.theme;
  picker({
    title: 'colorscheme', items: THEMES.map(t => ({ label: t, preview: () => preview('estilo/paleta.md') })),
    onMove: it => setTheme(it.label, true), onPick: it => setTheme(it.label), onCancel: () => setTheme(orig, true)
  });
}

/* ---------- which-key ---------- */
const WK = [
  ['e', 'explorador', toggleTree], ['f', 'procurar arquivo', pickFile], ['t', 'terminal', () => openTerm('matrizes')],
  ['c', 'trocar tema', pickTheme], ['n', 'números relativos', () => setOpt(S.rnu ? 'nornu' : 'rnu')],
  ['d', 'painel inicial', showDash], ['?', 'sobre os atalhos', () => open('recursos/which-key.md')]
];
function showWK() {
  S.pending = 'leader';
  E.wk.innerHTML = '<div class="wk-t">espaço +</div>' + WK.map(([k, d]) => `<button class="wk-i" data-k="${esc(k)}"><b>${esc(k)}</b> <span class="mk">→</span> ${esc(d)}</button>`).join('');
  E.wk.hidden = false;
}
function hideWK() { S.pending = ''; E.wk.hidden = true; }
function leader(k) { hideWK(); const w = WK.find(x => x[0] === k); if (w) w[2](); }
E.wk.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) leader(b.dataset.k); });

/* ---------- terminal com gravação ---------- */
let termRun = 0, termSession = null;
function openTerm(name) {
  if (!SESSIONS[name]) return err(`E: gravação não encontrada: ${name}`);
  hideDash();
  E.term.hidden = false;
  termSession = name;
  playTerm();
}
function closeTerm() { termRun++; E.term.hidden = true; if (S.mode === 'TERMINAL') setMode('NORMAL'); }
async function playTerm() {
  const id = ++termRun, s = SESSIONS[termSession], out = E.termOut, alive = () => id === termRun;
  E.termTitle.textContent = `term://${s.cwd} — ${termSession} (gravação simulada)`;
  out.replaceChildren();
  setMode('TERMINAL');
  const add = (t, cls) => { const sp = document.createElement('span'); if (cls) sp.className = cls; sp.textContent = t; out.appendChild(sp); out.scrollTop = out.scrollHeight; return sp; };
  const type = async (t, cls) => { const sp = add('', cls); for (const ch of t) { if (!alive()) return; sp.textContent += ch; out.scrollTop = out.scrollHeight; await sleep(30 + Math.random() * 50); } };
  const prompt = () => add(`${s.user}:${s.cwd}$ `, 'tp');
  for (const [k, v] of s.steps) {
    if (!alive()) return;
    if (k === '$') { prompt(); await sleep(350); await type(v, 'tc'); add('\n'); await sleep(300); }
    else if (k === 'p') { add(v); await sleep(450); }
    else if (k === 'i') { await type(v, 'ti'); add('\n'); await sleep(250); }
    else if (k === 'o') { add(v + '\n'); await sleep(110); }
    else if (k === 'c') { add(v + '\n', 'tm'); await sleep(110); }
    else if (k === 'w') await sleep(v);
  }
  if (!alive()) return;
  prompt(); add(' ', 'tcur');
  add('\n\n[gravação terminou — r repete · :q fecha]', 'tm');
  if (S.mode === 'TERMINAL') setMode('NORMAL');
}
$('#term-x').addEventListener('click', closeTerm);

/* ---------- painel inicial ---------- */
function showDash() { closePick(false); hideWK(); E.dash.hidden = false; setMode('NORMAL'); E.file.textContent = '[painel]'; E.diff.innerHTML = ''; E.pos.textContent = '0:0  All'; }
function hideDash() { E.dash.hidden = true; }
function dashKey(k) {
  const acts = {
    r: () => open('README.md'), f: pickFile, t: () => openTerm('matrizes'), c: pickTheme,
    '?': () => open('recursos/which-key.md'), q: () => (S.active ? hideDash() : open('README.md'))
  };
  if (!acts[k]) return false;
  acts[k]();
  return true;
}
E.dash.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) dashKey(b.dataset.k); });
$('#dash-foot').textContent = `${PATHS.length} arquivos · ${THEMES.length} temas · ${Object.keys(SESSIONS).length} gravações · 0 dependências`;

/* ---------- teclado ---------- */
let gPending = false;
const rowH = () => (rows[0] ? rows[0].getBoundingClientRect().height : 25);
document.addEventListener('keydown', e => {
  if (e.target === E.cmdi || e.target === pInput) return;
  if (e.metaKey || e.altKey) return;
  const k = e.key;
  if (e.ctrlKey) {
    if ((k === 'd' || k === 'u') && rows.length) {
      e.preventDefault();
      const h = Math.max(1, Math.floor(E.buf.clientHeight / rowH() / 2));
      setCursor(S.cur[S.active] + (k === 'd' ? h : -h));
    }
    return;
  }
  if (S.pending === 'leader') { e.preventDefault(); return k === 'Escape' ? hideWK() : leader(k); }
  if (k === 'Escape') { hideWK(); return msg(''); }
  if (k === ':') { e.preventDefault(); return enterCmd(':'); }
  if (k === ' ') { e.preventDefault(); return showWK(); }
  if (!E.dash.hidden) { if (dashKey(k === 'Enter' ? 'r' : k)) e.preventDefault(); return; }
  if (k === '/') { e.preventDefault(); return enterCmd('/'); }
  if (!E.term.hidden && k === 'r') return playTerm();
  if (!rows.length) return;
  const c = S.cur[S.active];
  if (gPending) {
    gPending = false;
    if (k === 'g') return setCursor(0);
    if (k === 't') return cycleTab(1);
    if (k === 'T') return cycleTab(-1);
  }
  switch (k) {
    case 'j': case 'ArrowDown': e.preventDefault(); return setCursor(c + 1);
    case 'k': case 'ArrowUp': e.preventDefault(); return setCursor(c - 1);
    case 'G': case 'End': e.preventDefault(); return setCursor(rows.length - 1);
    case 'Home': e.preventDefault(); return setCursor(0);
    case 'g': gPending = true; return;
    case 'n': return jump(1);
    case 'N': return jump(-1);
    case 'Enter': { const a = rows[c].querySelector('a'); if (a) { e.preventDefault(); a.click(); } return; }
  }
});

/* ---------- mouse e toque ---------- */
E.buf.addEventListener('click', e => { const r = e.target.closest('.ln[data-i]'); if (r && !e.target.closest('a')) setCursor(+r.dataset.i); });
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-cmd]');
  if (!a) return;
  e.preventDefault();
  const r = a.closest('#buf .ln[data-i]');
  if (r) setCursor(+r.dataset.i);
  run(a.dataset.cmd);
});
E.tabs.addEventListener('click', e => {
  const x = e.target.closest('[data-close]');
  if (x) return closeTab(x.dataset.close);
  const t = e.target.closest('.tab');
  if (t) open(t.dataset.p);
});
E.tree.addEventListener('click', e => {
  const d = e.target.closest('[data-d]');
  if (d) { folded[d.dataset.d] = !folded[d.dataset.d]; return renderTree(); }
  const f = e.target.closest('[data-p]');
  if (f) { open(f.dataset.p); if (innerWidth <= 820) { treeOpen = false; renderTree(); } }
});
$('#keys').addEventListener('click', e => {
  const b = e.target.closest('[data-key]');
  if (b) document.dispatchEvent(new KeyboardEvent('keydown', { key: b.dataset.key }));
});

/* ---------- dado ao vivo: último commit (virtual text) ---------- */
fetch(`https://api.github.com/repos/${REPO}/commits?per_page=1`)
  .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
  .then(j => {
    const days = Math.floor((Date.now() - new Date(j[0].commit.author.date)) / 864e5);
    const when = days === 0 ? 'hoje' : days === 1 ? 'ontem' : `há ${days} dias`;
    S.vars.gitdate = `último commit do portfólio ${when}: "${j[0].commit.message.split('\n')[0]}"`;
  })
  .catch(() => { S.vars.gitdate = 'o GitHub não respondeu agora'; })
  .finally(() => document.querySelectorAll('.vt[data-vt]').forEach(v => { v.textContent = '  ■ ' + fill(v.dataset.vt); }));

/* ---------- início ---------- */
setTheme(localStorage.getItem('nv-theme') || 'everblush', true);
renderTabs(); renderTree();
const hash = decodeURIComponent(location.hash.slice(1));
if (FILES[hash]) open(hash);
else {
  open('README.md');
  if (!localStorage.getItem('nv-seen')) { showDash(); localStorage.setItem('nv-seen', '1'); }
}
msg('espaço → atalhos    : → comandos    / → busca');
})();
