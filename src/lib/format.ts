export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)} ${units[i]}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} dtk`;
}

export function formatDateID(isoOrMs: string | number): string {
  const date = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeID(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function sanitizeBaseName(fileName: string): string {
  return fileName.replace(/\.apk$/i, '').replace(/[^\w.\- ()]/g, '_').trim() || 'app';
}

export function ensureSigPackFileName(
  fileName: string,
  requiredExt: string
): string {
  const ext = requiredExt.startsWith('.') ? requiredExt : `.${requiredExt}`;
  const cleaned = fileName.replace(/[\\/:*?"<>|]/g, '_').trim();
  const baseName = cleaned.toLowerCase().endsWith(ext.toLowerCase())
    ? cleaned.slice(0, -ext.length).trim()
    : cleaned;
  const safeBase = baseName || 'output';
  const tagged = safeBase.toLowerCase().includes('sigpack')
    ? safeBase
    : `${safeBase}-SigPack`;
  return `${tagged}${ext}`;
}

export const APP_BRAND_SIGNATURE = 'SigPack | Aed Studio Creative';

export function ensureSigPackFolderName(folderName: string): string {
  const cleaned = (folderName || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned) return 'SigPack';
  return cleaned.toLowerCase().includes('sigpack')
    ? cleaned
    : `SigPack-${cleaned}`;
}

export function resolveOutputFilename(
  originalName: string,
  pattern: string,
  date: Date = new Date()
): string {
  const base = sanitizeBaseName(originalName);
  const yyyy = date.getFullYear().toString();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const dateStr = `${yyyy}${mm}${dd}`;
  const timeStr = `${hh}${min}`;

  let result = (pattern || '{name}-SigPack-signed.apk')
    .replaceAll('{name}', base)
    .replaceAll('{date}', dateStr)
    .replaceAll('{time}', timeStr)
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();

  if (!result) result = `${base}-SigPack-signed.apk`;
  return ensureSigPackFileName(result, '.apk');
}

export function bytesToBinaryString(bytes: Uint8Array): string {
  let out = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return out;
}

export function binaryStringToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  return btoa(bytesToBinaryString(bytes));
}

export function bytesToHexColon(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(':');
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

export function writeUint32LE(bytes: Uint8Array, offset: number, val: number): void {
  bytes[offset] = val & 0xff;
  bytes[offset + 1] = (val >>> 8) & 0xff;
  bytes[offset + 2] = (val >>> 16) & 0xff;
  bytes[offset + 3] = (val >>> 24) & 0xff;
}

export function writeUint64LE(bytes: Uint8Array, offset: number, val: number | bigint): void {
  let big = typeof val === 'bigint' ? val : BigInt(val);
  for (let i = 0; i < 8; i++) {
    bytes[offset + i] = Number(big & 0xffn);
    big >>= 8n;
  }
}

export function readUint64LE(bytes: Uint8Array, offset: number): bigint {
  let val = 0n;
  for (let i = 7; i >= 0; i--) {
    val = (val << 8n) | BigInt(bytes[offset + i]);
  }
  return val;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function shortFingerprint(fp: string): string {
  if (!fp) return '-';
  const parts = fp.split(':');
  if (parts.length <= 8) return fp;
  return `${parts.slice(0, 4).join(':')}…${parts.slice(-4).join(':')}`;
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return new Uint8Array(digest);
}

export function formatDosDateTime(date: Date = new Date()): { modTime: number; modDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const modTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((Math.floor(date.getSeconds() / 2)) & 0x1f);
  const modDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { modTime, modDate };
}
