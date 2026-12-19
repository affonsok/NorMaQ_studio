import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { getConfig } from './config';

// === AES-256-GCM CREDENTIAL ENCRYPTION ===
function deriveMasterKey(): Buffer {
  const raw = getConfig().encryptionMasterKey;
  if (!raw || raw.length < 32) {
    throw new Error('ENCRYPTION_MASTER_KEY ausente ou curta demais (mínimo 32 caracteres).');
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf-8').digest();
}

export function encryptSecret(plainText: string): string {
  const key = deriveMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(cipherText: string): string {
  if (!cipherText.startsWith('enc:v1:')) {
    throw new Error('Formato de segredo criptografado inválido.');
  }
  const parts = cipherText.split(':');
  if (parts.length !== 5) throw new Error('Payload criptografado corrompido.');
  const [, , ivHex, tagHex, dataHex] = parts;
  const key = deriveMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf-8');
}

// === HASHING & IDS ===
export function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
}

// === SANITIZATION ===
export function sanitizeFileName(name: string): string {
  const base = path
    .basename(String(name || 'documento.txt'))
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '');
  return base.slice(0, 120) || 'documento.txt';
}

export function sanitizeText(value: unknown, maxLen = 40000): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

// === MAGIC BYTES VALIDATION ===
const ALLOWED_UPLOAD_EXTS = new Set(['.pdf', '.docx', '.xlsx', '.txt', '.md', '.csv']);

export function validateUploadMagicBytes(buffer: Buffer, fileName: string): { ok: boolean; error?: string; mime: string } {
  const ext = path.extname(fileName).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
    return {
      ok: false,
      error: `Extensão "${ext || 'desconhecida'}" não permitida. Aceitos: PDF, DOCX, XLSX, TXT, MD, CSV.`,
      mime: 'application/octet-stream',
    };
  }
  if (buffer.length === 0) {
    return { ok: false, error: 'Arquivo vazio.', mime: 'application/octet-stream' };
  }

  if (ext === '.pdf') {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      return { ok: false, error: 'Assinatura binária inválida para PDF (magic bytes divergentes).', mime: 'application/pdf' };
    }
    return { ok: true, mime: 'application/pdf' };
  }

  if (ext === '.docx' || ext === '.xlsx') {
    // OOXML files are ZIP containers starting with PK\x03\x04
    const isZip =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
      (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);
    if (!isZip) {
      return {
        ok: false,
        error: `Assinatura binária inválida para ${ext.toUpperCase()} (esperado container OOXML/ZIP).`,
        mime: 'application/octet-stream',
      };
    }
    const mime =
      ext === '.docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return { ok: true, mime };
  }

  // Plain text formats (.txt, .md, .csv): reject obvious binary / null bytes
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0x00) {
      return { ok: false, error: 'Arquivo de texto contém bytes binários não permitidos.', mime: 'text/plain' };
    }
  }
  const mime = ext === '.csv' ? 'text/csv' : ext === '.md' ? 'text/markdown' : 'text/plain';
  return { ok: true, mime };
}

// === STRICT ANTI-SSRF (HTTPS ONLY + DNS RESOLUTION + PRIVATE CIDR BLOCKING) ===
function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase().split('%')[0];
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // fc00::/7
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // fe80::/10
  }
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) return isPrivateIpv4(mapped);
  }
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIpv4(ip);
  if (family === 6) return isPrivateIpv6(ip);
  return true;
}

export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL inválida.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Apenas conexões HTTPS (https://) são permitidas por política de segurança.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Credenciais embutidas na URL não são permitidas.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Host interno ou loopback bloqueado.');
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new Error('Endereço IP privado, link-local ou loopback bloqueado.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('Não foi possível resolver o DNS do host informado.');
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error(`Host resolve para endereço IP privado ou bloqueado (${rec.address}).`);
    }
  }
  return parsed;
}

export async function safeExternalFetch(
  rawUrl: string,
  options?: { headers?: Record<string, string>; timeoutMs?: number; maxRedirects?: number; maxBytes?: number }
): Promise<{ status: number; headers: Headers; body: Buffer }> {
  const timeoutMs = options?.timeoutMs ?? 8000;
  const maxRedirects = options?.maxRedirects ?? 3;
  const maxBytes = options?.maxBytes ?? 5 * 1024 * 1024;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp: Response;
    try {
      resp = await fetch(validated.toString(), {
        method: 'GET',
        headers: options?.headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        throw new Error(`Redirect HTTP ${resp.status} sem cabeçalho Location.`);
      }
      if (hop === maxRedirects) {
        throw new Error('Número máximo de redirecionamentos excedido.');
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    const declaredLen = Number(resp.headers.get('content-length') || 0);
    if (declaredLen > maxBytes) {
      throw new Error(`Resposta remota excede o limite de ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    }

    const arrBuf = await resp.arrayBuffer();
    if (arrBuf.byteLength > maxBytes) {
      throw new Error(`Resposta remota excede o limite de ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    }
    return { status: resp.status, headers: resp.headers, body: Buffer.from(arrBuf) };
  }

  throw new Error('Falha ao seguir redirecionamentos seguros.');
}

// === CSV & HTML HELPERS ===
export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function csvCell(raw: unknown): string {
  const str = String(raw ?? '').replace(/\r?\n/g, ' ');
  return /[;"]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

// === DETERMINISTIC 128-DIM TEXT EMBEDDING FOR PGVECTOR ===
const EMBED_DIM = 128;

export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Float64Array(EMBED_DIM);
  const tokens = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);

  for (const tok of tokens) {
    const hash = crypto.createHash('sha256').update(tok).digest();
    const idx1 = hash.readUInt16BE(0) % EMBED_DIM;
    const idx2 = hash.readUInt16BE(2) % EMBED_DIM;
    const sign1 = (hash[4] & 1) === 0 ? 1 : -1;
    const sign2 = (hash[5] & 1) === 0 ? 1 : -1;
    vec[idx1] += sign1 * 1.0;
    vec[idx2] += sign2 * 0.5;
  }

  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < EMBED_DIM; i++) vec[i] = Number((vec[i] / norm).toFixed(6));
  }
  return Array.from(vec);
}

export function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}
