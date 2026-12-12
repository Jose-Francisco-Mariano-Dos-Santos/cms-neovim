// Primitivas de segurança, só com node:crypto: senhas (scrypt), 2FA (TOTP, RFC 6238),
// hash de integridade (SHA-256) e cifra de backup (AES-256-GCM com chave derivada da senha).

import { scryptSync, randomBytes, timingSafeEqual, createHmac, createHash, createCipheriv, createDecipheriv } from 'node:crypto';

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function validarSenha(s) {
  if (typeof s !== 'string' || s.length < 10) return 'a senha precisa ter pelo menos 10 caracteres';
  if (s.length > 200) return 'a senha pode ter no máximo 200 caracteres';
  if (/^(.)\1+$/.test(s)) return 'a senha não pode ser um caractere repetido';
  return null;
}

export function hashSenha(senha) {
  const sal = randomBytes(16);
  const h = scryptSync(senha, sal, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${sal.toString('base64')}$${h.toString('base64')}`;
}

export function conferirSenha(senha, guardado) {
  const [alg, N, r, p, sal, h] = String(guardado ?? '').split('$');
  if (alg !== 'scrypt' || !sal || !h) return false;
  const esperado = Buffer.from(h, 'base64');
  const x = scryptSync(String(senha), Buffer.from(sal, 'base64'), esperado.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return timingSafeEqual(x, esperado);
}

// gasto de tempo equivalente a conferir uma senha (login inexistente não responde mais rápido)
const FALSO = hashSenha('senha-que-nao-existe-' + randomBytes(8).toString('hex'));
export const conferirFalso = senha => { conferirSenha(senha, FALSO); return false; };

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0, valor = 0, out = '';
  for (const b of buf) { valor = (valor << 8) | b; bits += 8; while (bits >= 5) { out += B32[(valor >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(valor << (5 - bits)) & 31];
  return out;
}
export function deBase32(s) {
  const limpo = String(s).toUpperCase().replace(/[\s=]/g, '');
  let bits = 0, valor = 0; const out = [];
  for (const c of limpo) {
    const i = B32.indexOf(c); if (i < 0) throw new Error('segredo base32 inválido');
    valor = (valor << 5) | i; bits += 5;
    if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const novoSegredoTotp = () => base32(randomBytes(20));

export function codigoTotp(segredo, passo, digitos = 6) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(passo));
  const h = createHmac('sha1', deBase32(segredo)).update(b).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digitos).padStart(digitos, '0');
}

// Devolve o passo usado (para impedir reuso do mesmo código) ou 0 se o código não confere.
export function conferirTotp(segredo, codigo, ultimoPasso = 0, agora = Date.now()) {
  const c = String(codigo ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return 0;
  const passo = Math.floor(agora / 30000);
  for (const d of [-1, 0, 1]) {
    const p = passo + d;
    if (p > ultimoPasso && timingSafeEqual(Buffer.from(codigoTotp(segredo, p)), Buffer.from(c))) return p;
  }
  return 0;
}

export const uriTotp = (segredo, login, emissor = 'cms-neovim') =>
  `otpauth://totp/${encodeURIComponent(emissor)}:${encodeURIComponent(login)}?secret=${segredo}&issuer=${encodeURIComponent(emissor)}&algorithm=SHA1&digits=6&period=30`;

export const sha256 = dados => createHash('sha256').update(dados).digest('hex');
export const novoToken = () => randomBytes(32).toString('hex');

// Cifra: "CMSB1" + sal(16) + iv(12) + etiqueta(16) + dados. Chave = scrypt(senha, sal).
const MAGICO = Buffer.from('CMSB1');
export const estaCifrado = buf => buf.subarray(0, 5).equals(MAGICO);

export function cifrar(dados, senha) {
  const sal = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', scryptSync(senha, sal, 32, SCRYPT), iv);
  const corpo = Buffer.concat([c.update(dados), c.final()]);
  return Buffer.concat([MAGICO, sal, iv, c.getAuthTag(), corpo]);
}

export function decifrar(buf, senha) {
  if (!estaCifrado(buf)) throw new Error('o arquivo não está cifrado');
  if (!senha) throw new Error('este backup é cifrado: informe a senha (CMS_BACKUP_SENHA)');
  const sal = buf.subarray(5, 21), iv = buf.subarray(21, 33), tag = buf.subarray(33, 49);
  const d = createDecipheriv('aes-256-gcm', scryptSync(senha, sal, 32, SCRYPT), iv);
  d.setAuthTag(tag);
  try { return Buffer.concat([d.update(buf.subarray(49)), d.final()]); }
  catch { throw new Error('senha errada ou backup corrompido'); }
}
