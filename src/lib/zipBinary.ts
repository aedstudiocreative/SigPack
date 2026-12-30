import {
  concatBytes,
  crc32,
  formatDosDateTime,
  readUint32LE,
  readUint64LE,
  writeUint32LE,
  writeUint64LE,
} from './format';

const SIG_LFH = 0x04034b50;
const SIG_CDH = 0x02014b50;
const SIG_EOCD = 0x06054b50;

export const APK_SIG_BLOCK_MAGIC = new TextEncoder().encode('APK Sig Block 42');
export const APK_SIG_SCHEME_V2_ID = 0x7109871a;
export const APK_SIG_SCHEME_V3_ID = 0xf05368c0;

export interface ZipEntryRaw {
  name: string;
  nameBytes: Uint8Array;
  versionMadeBy: number;
  versionNeeded: number;
  flags: number;
  method: number; // 0 = stored, 8 = deflate
  modTime: number;
  modDate: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  diskNumberStart: number;
  internalAttrs: number;
  externalAttrs: number;
  localHeaderOffset: number;
  localDataOffset: number;
  localExtra: Uint8Array;
  centralExtra: Uint8Array;
  comment: Uint8Array;
  compressedData: Uint8Array;
}

export interface ApkSigningBlockPair {
  id: number;
  value: Uint8Array;
}

export interface ParsedApkZip {
  rawBytes: Uint8Array;
  entries: ZipEntryRaw[];
  cdOffset: number;
  cdSize: number;
  eocdOffset: number;
  eocdComment: Uint8Array;
  signingBlockOffset: number | null;
  signingBlockSize: number;
  signingBlockPairs: ApkSigningBlockPair[];
}

export interface WrittenApkZip {
  bytes: Uint8Array;
  cdOffset: number;
  cdSize: number;
  eocdOffset: number;
  alignedCount: number;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const utf8Encoder = new TextEncoder();

export function findEocdOffset(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      const commentLen = bytes[i + 20] | (bytes[i + 21] << 8);
      if (i + 22 + commentLen === bytes.length) {
        return i;
      }
    }
  }
  return -1;
}

export function parseApkSigningBlock(
  bytes: Uint8Array,
  cdOffset: number
): { offset: number; size: number; pairs: ApkSigningBlockPair[] } | null {
  if (cdOffset < 32) return null;
  const magicStart = cdOffset - 16;
  for (let i = 0; i < 16; i++) {
    if (bytes[magicStart + i] !== APK_SIG_BLOCK_MAGIC[i]) {
      return null;
    }
  }
  const footerSize = readUint64LE(bytes, cdOffset - 24);
  if (footerSize < 24n || footerSize > BigInt(cdOffset)) {
    return null;
  }
  const totalBlockSize = Number(footerSize) + 8;
  const blockStart = cdOffset - totalBlockSize;
  if (blockStart < 0) return null;

  const headerSize = readUint64LE(bytes, blockStart);
  if (headerSize !== footerSize) return null;

  const pairs: ApkSigningBlockPair[] = [];
  let cursor = blockStart + 8;
  const pairsEnd = cdOffset - 24;
  while (cursor + 12 <= pairsEnd) {
    const pairLen = Number(readUint64LE(bytes, cursor));
    cursor += 8;
    if (pairLen < 4 || cursor + pairLen > pairsEnd) break;
    const id = readUint32LE(bytes, cursor);
    const valueLen = pairLen - 4;
    const value = bytes.subarray(cursor + 4, cursor + 4 + valueLen);
    pairs.push({ id, value });
    cursor += pairLen;
  }

  return { offset: blockStart, size: totalBlockSize, pairs };
}

export function parseApkZip(bytes: Uint8Array): ParsedApkZip {
  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    throw new Error('Struktur ZIP/APK tidak valid: End of Central Directory tidak ditemukan.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const commentLen = view.getUint16(eocdOffset + 20, true);
  const eocdComment = bytes.subarray(eocdOffset + 22, eocdOffset + 22 + commentLen);

  if (cdOffset === 0xffffffff || totalEntries === 0xffff) {
    throw new Error('Format ZIP64 (>4GB) belum didukung oleh pemroses browser.');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Offset Central Directory pada APK rusak atau terpotong.');
  }

  const sigBlock = parseApkSigningBlock(bytes, cdOffset);

  const entries: ZipEntryRaw[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > eocdOffset || view.getUint32(cursor, true) !== SIG_CDH) {
      throw new Error('Entri Central Directory rusak saat membaca file APK.');
    }
    const versionMadeBy = view.getUint16(cursor + 4, true);
    const versionNeeded = view.getUint16(cursor + 6, true);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const modTime = view.getUint16(cursor + 12, true);
    const modDate = view.getUint16(cursor + 14, true);
    const entryCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const fileCommentLen = view.getUint16(cursor + 32, true);
    const diskNumberStart = view.getUint16(cursor + 34, true);
    const internalAttrs = view.getUint16(cursor + 36, true);
    const externalAttrs = view.getUint32(cursor + 38, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const centralExtra = bytes.subarray(
      cursor + 46 + nameLen,
      cursor + 46 + nameLen + extraLen
    );
    const comment = bytes.subarray(
      cursor + 46 + nameLen + extraLen,
      cursor + 46 + nameLen + extraLen + fileCommentLen
    );
    cursor += 46 + nameLen + extraLen + fileCommentLen;

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== SIG_LFH) {
      throw new Error(`Local File Header tidak valid untuk entri ${utf8Decoder.decode(nameBytes)}.`);
    }

    const lfhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const localExtra = bytes.subarray(
      localHeaderOffset + 30 + lfhNameLen,
      localHeaderOffset + 30 + lfhNameLen + lfhExtraLen
    );
    const localDataOffset = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    if (localDataOffset + compressedSize > bytes.length) {
      throw new Error(`Data file terpotong untuk entri ${utf8Decoder.decode(nameBytes)}.`);
    }
    const compressedData = bytes.subarray(localDataOffset, localDataOffset + compressedSize);

    entries.push({
      name: utf8Decoder.decode(nameBytes),
      nameBytes,
      versionMadeBy,
      versionNeeded,
      flags,
      method,
      modTime,
      modDate,
      crc32: entryCrc,
      compressedSize,
      uncompressedSize,
      diskNumberStart,
      internalAttrs,
      externalAttrs,
      localHeaderOffset,
      localDataOffset,
      localExtra,
      centralExtra,
      comment,
      compressedData,
    });
  }

  return {
    rawBytes: bytes,
    entries,
    cdOffset,
    cdSize,
    eocdOffset,
    eocdComment,
    signingBlockOffset: sigBlock ? sigBlock.offset : null,
    signingBlockSize: sigBlock ? sigBlock.size : 0,
    signingBlockPairs: sigBlock ? sigBlock.pairs : [],
  };
}

export function isV1SignatureFile(name: string): boolean {
  if (!name.startsWith('META-INF/')) return false;
  const sub = name.slice('META-INF/'.length);
  if (sub.includes('/')) return false;
  const upper = sub.toUpperCase();
  return (
    upper === 'MANIFEST.MF' ||
    upper.endsWith('.SF') ||
    upper.endsWith('.RSA') ||
    upper.endsWith('.DSA') ||
    upper.endsWith('.EC') ||
    upper.startsWith('SIG-')
  );
}

export async function inflateEntryData(entry: ZipEntryRaw): Promise<Uint8Array> {
  if (entry.method === 0) {
    return entry.compressedData;
  }
  if (entry.method !== 8) {
    throw new Error(
      `Metode kompresi ${entry.method} pada "${entry.name}" tidak didukung (hanya Stored & Deflate).`
    );
  }
  if (entry.compressedData.length === 0) {
    return new Uint8Array(0);
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser ini tidak mendukung DecompressionStream untuk membaca file DEFLATE.');
  }

  const copy = new Uint8Array(entry.compressedData.byteLength);
  copy.set(entry.compressedData);
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export function createStoredEntry(name: string, data: Uint8Array, date?: Date): ZipEntryRaw {
  const nameBytes = utf8Encoder.encode(name);
  const { modTime, modDate } = formatDosDateTime(date);
  const sum = crc32(data);
  return {
    name,
    nameBytes,
    versionMadeBy: 20,
    versionNeeded: 20,
    flags: 0x0800, // UTF-8 filename
    method: 0, // Stored
    modTime,
    modDate,
    crc32: sum,
    compressedSize: data.length,
    uncompressedSize: data.length,
    diskNumberStart: 0,
    internalAttrs: 0,
    externalAttrs: 0,
    localHeaderOffset: 0,
    localDataOffset: 0,
    localExtra: new Uint8Array(0),
    centralExtra: new Uint8Array(0),
    comment: new Uint8Array(0),
    compressedData: data,
  };
}

export async function replaceEntryData(
  original: ZipEntryRaw,
  uncompressedData: Uint8Array
): Promise<ZipEntryRaw> {
  const sum = crc32(uncompressedData);
  let method = 0;
  let compressedData: Uint8Array = uncompressedData;

  if (original.method === 8 && typeof CompressionStream !== 'undefined') {
    try {
      const copy = new Uint8Array(uncompressedData.byteLength);
      copy.set(uncompressedData);
      const cs = new CompressionStream('deflate-raw');
      const stream = new Blob([copy]).stream().pipeThrough(cs);
      const ab = await new Response(stream).arrayBuffer();
      const deflated = new Uint8Array(ab);
      if (deflated.length < uncompressedData.length) {
        method = 8;
        compressedData = deflated;
      }
    } catch {
      method = 0;
      compressedData = uncompressedData;
    }
  }

  return {
    ...original,
    flags: original.flags & ~0x0008,
    method,
    crc32: sum,
    compressedSize: compressedData.length,
    uncompressedSize: uncompressedData.length,
    compressedData,
  };
}

/**
 * Strip previous zipalign zero padding or Android 0xd935 extra field before re-aligning.
 */
function stripPaddingExtra(extra: Uint8Array): Uint8Array {
  if (extra.length === 0) return extra;
  const out: number[] = [];
  let i = 0;
  while (i + 4 <= extra.length) {
    const id = extra[i] | (extra[i + 1] << 8);
    const len = extra[i + 2] | (extra[i + 3] << 8);
    if (i + 4 + len > extra.length) break;
    if (id !== 0xd935 && id !== 0x0000) {
      for (let k = 0; k < 4 + len; k++) out.push(extra[i + k]);
    }
    i += 4 + len;
  }
  return new Uint8Array(out);
}

export interface WriteZipOptions {
  zipAlign4: boolean;
  pageAlignSo: boolean;
  eocdComment?: Uint8Array;
}

export function writeAlignedApkZip(
  entries: ZipEntryRaw[],
  options: WriteZipOptions
): WrittenApkZip {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  let alignedCount = 0;

  for (const entry of entries) {
    const isDir = entry.name.endsWith('/');
    let extra = entry.localExtra;

    // Strip data descriptor flag (bit 3) since we always write exact sizes & crc32 in LFH
    const cleanFlags = entry.flags & ~0x0008;

    if (options.zipAlign4 && entry.method === 0 && !isDir && entry.compressedSize > 0) {
      const baseExtra = stripPaddingExtra(entry.localExtra);
      const isSo = entry.name.toLowerCase().endsWith('.so');
      const alignment = isSo && options.pageAlignSo ? 4096 : 4;
      const baseDataOffset = localOffset + 30 + entry.nameBytes.length + baseExtra.length;
      const rem = baseDataOffset % alignment;
      if (rem !== 0) {
        const padLen = alignment - rem;
        const padding = new Uint8Array(padLen);
        // Zero bytes match AOSP zipalign convention; if >= 4 use clean 0xd935 TLV for full parser compat
        if (padLen >= 4) {
          padding[0] = 0x35;
          padding[1] = 0xd9;
          padding[2] = (padLen - 4) & 0xff;
          padding[3] = ((padLen - 4) >>> 8) & 0xff;
        }
        extra = concatBytes([baseExtra, padding]);
        alignedCount++;
      } else {
        extra = baseExtra;
      }
    }

    const lfh = new Uint8Array(30);
    const lfhView = new DataView(lfh.buffer);
    lfhView.setUint32(0, SIG_LFH, true);
    lfhView.setUint16(4, entry.versionNeeded || 20, true);
    lfhView.setUint16(6, cleanFlags, true);
    lfhView.setUint16(8, entry.method, true);
    lfhView.setUint16(10, entry.modTime, true);
    lfhView.setUint16(12, entry.modDate, true);
    lfhView.setUint32(14, entry.crc32, true);
    lfhView.setUint32(18, entry.compressedSize, true);
    lfhView.setUint32(22, entry.uncompressedSize, true);
    lfhView.setUint16(26, entry.nameBytes.length, true);
    lfhView.setUint16(28, extra.length, true);

    const entryLocalOffset = localOffset;
    localParts.push(lfh, entry.nameBytes, extra, entry.compressedData);
    localOffset += 30 + entry.nameBytes.length + extra.length + entry.compressedData.length;

    const cdh = new Uint8Array(46);
    const cdhView = new DataView(cdh.buffer);
    cdhView.setUint32(0, SIG_CDH, true);
    cdhView.setUint16(4, entry.versionMadeBy || 20, true);
    cdhView.setUint16(6, entry.versionNeeded || 20, true);
    cdhView.setUint16(8, cleanFlags, true);
    cdhView.setUint16(10, entry.method, true);
    cdhView.setUint16(12, entry.modTime, true);
    cdhView.setUint16(14, entry.modDate, true);
    cdhView.setUint32(16, entry.crc32, true);
    cdhView.setUint32(20, entry.compressedSize, true);
    cdhView.setUint32(24, entry.uncompressedSize, true);
    cdhView.setUint16(28, entry.nameBytes.length, true);
    cdhView.setUint16(30, entry.centralExtra.length, true);
    cdhView.setUint16(32, entry.comment.length, true);
    cdhView.setUint16(34, 0, true);
    cdhView.setUint16(36, entry.internalAttrs, true);
    cdhView.setUint32(38, entry.externalAttrs, true);
    cdhView.setUint32(42, entryLocalOffset, true);

    centralParts.push(cdh, entry.nameBytes, entry.centralExtra, entry.comment);
  }

  const cdBytes = concatBytes(centralParts);
  const cdOffset = localOffset;
  const cdSize = cdBytes.length;

  const comment = options.eocdComment ?? new Uint8Array(0);
  const eocd = new Uint8Array(22 + comment.length);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, SIG_EOCD, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, cdOffset, true);
  eocdView.setUint16(20, comment.length, true);
  if (comment.length > 0) {
    eocd.set(comment, 22);
  }

  const allParts = [...localParts, cdBytes, eocd];
  const bytes = concatBytes(allParts);
  return {
    bytes,
    cdOffset,
    cdSize,
    eocdOffset: cdOffset + cdSize,
    alignedCount,
  };
}

export function buildApkSigningBlock(pairs: ApkSigningBlockPair[]): Uint8Array {
  const pairChunks: Uint8Array[] = [];
  let pairsLength = 0;

  for (const pair of pairs) {
    const pairLen = 4 + pair.value.length;
    const chunk = new Uint8Array(8 + 4 + pair.value.length);
    writeUint64LE(chunk, 0, pairLen);
    writeUint32LE(chunk, 8, pair.id);
    chunk.set(pair.value, 12);
    pairChunks.push(chunk);
    pairsLength += chunk.length;
  }

  // Size field = size of pairs + trailing uint64 size + 16-byte magic
  const blockSizeField = pairsLength + 8 + 16;
  const totalSize = 8 + blockSizeField;
  const block = new Uint8Array(totalSize);

  writeUint64LE(block, 0, blockSizeField);
  let cursor = 8;
  for (const chunk of pairChunks) {
    block.set(chunk, cursor);
    cursor += chunk.length;
  }
  writeUint64LE(block, cursor, blockSizeField);
  block.set(APK_SIG_BLOCK_MAGIC, cursor + 8);
  return block;
}

export function insertApkSigningBlock(
  zip: WrittenApkZip,
  signingBlock: Uint8Array
): Uint8Array {
  const beforeCd = zip.bytes.subarray(0, zip.cdOffset);
  const cdAndEocd = new Uint8Array(zip.bytes.length - zip.cdOffset);
  cdAndEocd.set(zip.bytes.subarray(zip.cdOffset));

  const newCdOffset = zip.cdOffset + signingBlock.length;
  const relEocdOffset = zip.eocdOffset - zip.cdOffset;
  writeUint32LE(cdAndEocd, relEocdOffset + 16, newCdOffset);

  return concatBytes([beforeCd, signingBlock, cdAndEocd]);
}
