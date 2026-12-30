import forge from 'node-forge';
import { ActiveSigningMaterial, getCertificateDerBytes, getPublicKeySpkiDerBytes } from './certManager';
import {
  APP_BRAND_SIGNATURE,
  binaryStringToBytes,
  bytesToBase64,
  bytesToBinaryString,
  concatBytes,
  sha256Bytes,
  writeUint32LE,
} from './format';
import { patchAndroidManifestTargetSdk } from './axmlPatcher';
import {
  APK_SIG_SCHEME_V2_ID,
  APK_SIG_SCHEME_V3_ID,
  ApkSigningBlockPair,
  buildApkSigningBlock,
  createStoredEntry,
  inflateEntryData,
  insertApkSigningBlock,
  isV1SignatureFile,
  parseApkZip,
  replaceEntryData,
  writeAlignedApkZip,
  ZipEntryRaw,
} from './zipBinary';

export const V2_SIG_ALGO_RSASSA_PKCS1_V1_5_SHA256 = 0x0103;
export const CHUNK_SIZE_BYTES = 1048576; // 1 MB per APK Signature Scheme v2/v3 spec
export const V3_MIN_SDK_VERSION = 28; // Android 9 (Pie), versi pertama yang mendukung v3
export const V3_MAX_SDK_VERSION = 0x7fffffff;
export const STRIPPING_PROTECTION_ATTR_ID = 0xbeeff00d;

export interface SignApkOptions {
  enableV1: boolean;
  enableV2: boolean;
  enableV3: boolean;
  enableZipAlign: boolean;
  pageAlignSo: boolean;
  stripExistingSignatures: boolean;
  updateTargetSdk?: boolean;
  targetSdkVersion?: number;
  signatureBaseName?: string;
  onProgress?: (progress: number, stageLabel: string) => void;
}

export interface SignApkResult {
  signedBlob: Blob;
  outputSize: number;
  schemes: ('v1' | 'v2' | 'v3')[];
  alignedCount: number;
  durationMs: number;
  entryCount: number;
  hasManifest: boolean;
  dexCount: number;
  targetSdkBefore?: number;
  targetSdkAfter?: number;
  targetSdkUpdated?: boolean;
}

const utf8Encoder = new TextEncoder();

function lengthPrefixed(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + data.length);
  writeUint32LE(out, 0, data.length);
  out.set(data, 4);
  return out;
}

/**
 * Wrap a JAR manifest line at 72 bytes UTF-8 with CRLF + single space continuation.
 */
function wrapManifestLine(line: string): string {
  const bytes = utf8Encoder.encode(line);
  if (bytes.length <= 72) return line;

  const chunks: string[] = [];
  let current = '';
  let currentByteLen = 0;
  let limit = 72;

  for (const ch of line) {
    const chBytes = utf8Encoder.encode(ch).length;
    if (currentByteLen + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentByteLen = chBytes;
      limit = 71; // account for leading single space
    } else {
      current += ch;
      currentByteLen += chBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks.join('\r\n ');
}

export async function computeApkV2ChunkedDigest(
  section1: Uint8Array,
  section3: Uint8Array,
  section4Eocd: Uint8Array
): Promise<Uint8Array> {
  // Section 4 EOCD must have CD offset field treated as section1.length
  const eocdForDigest = new Uint8Array(section4Eocd.length);
  eocdForDigest.set(section4Eocd);
  writeUint32LE(eocdForDigest, 16, section1.length);

  const sections = [section1, section3, eocdForDigest];
  const chunkDigests: Uint8Array[] = [];

  for (const section of sections) {
    for (let offset = 0; offset < section.length; offset += CHUNK_SIZE_BYTES) {
      const end = Math.min(offset + CHUNK_SIZE_BYTES, section.length);
      const chunk = section.subarray(offset, end);
      const framed = new Uint8Array(5 + chunk.length);
      framed[0] = 0xa5;
      writeUint32LE(framed, 1, chunk.length);
      framed.set(chunk, 5);
      chunkDigests.push(await sha256Bytes(framed));
    }
  }

  const topPayload = new Uint8Array(5 + chunkDigests.length * 32);
  topPayload[0] = 0x5a;
  writeUint32LE(topPayload, 1, chunkDigests.length);
  let pos = 5;
  for (const d of chunkDigests) {
    topPayload.set(d, pos);
    pos += 32;
  }

  return sha256Bytes(topPayload);
}

function sanitizeSignatureBaseName(raw?: string): string {
  const cleaned = (raw || 'AED')
    .replace(/\.(rsa|sf|dsa|ec)$/i, '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .toUpperCase()
    .slice(0, 8);
  return cleaned || 'AED';
}

async function buildV1SignatureEntries(
  entries: ZipEntryRaw[],
  material: ActiveSigningMaterial,
  apkSignedSchemes: number[],
  signatureBaseName: string,
  onProgress?: (pct: number, label: string) => void
): Promise<ZipEntryRaw[]> {
  const fileEntries = entries.filter(
    (e) => !e.name.endsWith('/') && !isV1SignatureFile(e.name)
  );

  const manifestHeader = `Manifest-Version: 1.0\r\nCreated-By: ${APP_BRAND_SIGNATURE}\r\n\r\n`;
  const manifestSections: Array<{ name: string; sectionText: string }> = [];

  for (let i = 0; i < fileEntries.length; i++) {
    const entry = fileEntries[i];
    const uncompressed = await inflateEntryData(entry);
    const digest = await sha256Bytes(uncompressed);
    const b64Digest = bytesToBase64(digest);

    const sectionText =
      `${wrapManifestLine(`Name: ${entry.name}`)}\r\n` +
      `SHA-256-Digest: ${b64Digest}\r\n\r\n`;
    manifestSections.push({ name: entry.name, sectionText });

    if (onProgress && (i % 15 === 0 || i === fileEntries.length - 1)) {
      const pct = 15 + Math.round(((i + 1) / Math.max(1, fileEntries.length)) * 45);
      onProgress(pct, `Menghitung digest v1 (${i + 1}/${fileEntries.length})`);
    }
  }

  const manifestText =
    manifestHeader + manifestSections.map((s) => s.sectionText).join('');
  const manifestBytes = utf8Encoder.encode(manifestText);
  const manifestDigestB64 = bytesToBase64(await sha256Bytes(manifestBytes));

  let sfText =
    'Signature-Version: 1.0\r\n' +
    `Created-By: ${APP_BRAND_SIGNATURE}\r\n` +
    `SHA-256-Digest-Manifest: ${manifestDigestB64}\r\n`;
  if (apkSignedSchemes.length > 0) {
    sfText += `X-Android-APK-Signed: ${apkSignedSchemes.join(', ')}\r\n`;
  }
  sfText += '\r\n';

  for (const section of manifestSections) {
    const secBytes = utf8Encoder.encode(section.sectionText);
    const secDigestB64 = bytesToBase64(await sha256Bytes(secBytes));
    sfText +=
      `${wrapManifestLine(`Name: ${section.name}`)}\r\n` +
      `SHA-256-Digest: ${secDigestB64}\r\n\r\n`;
  }

  const sfBytes = utf8Encoder.encode(sfText);

  if (onProgress) onProgress(65, `Membuat tanda tangan PKCS#7 (${signatureBaseName}.RSA)...`);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(bytesToBinaryString(sfBytes), 'raw');
  for (const cert of material.certificateChain) {
    p7.addCertificate(cert);
  }
  p7.addSigner({
    key: material.privateKey,
    certificate: material.certificate,
    digestAlgorithm: forge.pki.oids.sha256,
  });
  p7.sign({ detached: true });

  const rsaDer = forge.asn1.toDer(p7.toAsn1()).getBytes();
  const rsaBytes = binaryStringToBytes(rsaDer);
  const now = new Date();

  return [
    createStoredEntry('META-INF/MANIFEST.MF', manifestBytes, now),
    createStoredEntry(`META-INF/${signatureBaseName}.SF`, sfBytes, now),
    createStoredEntry(`META-INF/${signatureBaseName}.RSA`, rsaBytes, now),
  ];
}

function uint32LeBytes(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  writeUint32LE(buf, 0, value);
  return buf;
}

function buildDigestsAndCerts(
  topDigest: Uint8Array,
  material: ActiveSigningMaterial
): { digestsSeq: Uint8Array; certsSeq: Uint8Array } {
  const algoBuf = uint32LeBytes(V2_SIG_ALGO_RSASSA_PKCS1_V1_5_SHA256);
  const digestEntry = lengthPrefixed(concatBytes([algoBuf, lengthPrefixed(topDigest)]));
  const digestsSeq = lengthPrefixed(digestEntry);

  const certEntries = material.certificateChain.map((cert) =>
    lengthPrefixed(getCertificateDerBytes(cert))
  );
  const certsSeq = lengthPrefixed(concatBytes(certEntries));

  return { digestsSeq, certsSeq };
}

function signBlockSignedData(
  signedData: Uint8Array,
  material: ActiveSigningMaterial
): { signaturesSeq: Uint8Array; pubKeySeq: Uint8Array } {
  const md = forge.md.sha256.create();
  md.update(bytesToBinaryString(signedData), 'raw');
  const sigBinary = material.privateKey.sign(md);
  const sigBytes = binaryStringToBytes(sigBinary);

  const sigAlgoBuf = uint32LeBytes(V2_SIG_ALGO_RSASSA_PKCS1_V1_5_SHA256);
  const sigEntry = lengthPrefixed(concatBytes([sigAlgoBuf, lengthPrefixed(sigBytes)]));
  const signaturesSeq = lengthPrefixed(sigEntry);

  const pubKeyDer = getPublicKeySpkiDerBytes(
    material.certificate.publicKey as forge.pki.rsa.PublicKey
  );
  const pubKeySeq = lengthPrefixed(pubKeyDer);

  return { signaturesSeq, pubKeySeq };
}

function buildV2PairValue(
  topDigest: Uint8Array,
  material: ActiveSigningMaterial,
  includeV3StrippingProtection: boolean
): Uint8Array {
  const { digestsSeq, certsSeq } = buildDigestsAndCerts(topDigest, material);

  // Additional attribute: anti-stripping protection pointing to v3 when v3 is enabled
  let addAttrsSeq: Uint8Array;
  if (includeV3StrippingProtection) {
    const stripAttr = lengthPrefixed(
      concatBytes([uint32LeBytes(STRIPPING_PROTECTION_ATTR_ID), uint32LeBytes(3)])
    );
    addAttrsSeq = lengthPrefixed(stripAttr);
  } else {
    addAttrsSeq = lengthPrefixed(new Uint8Array(0));
  }

  const signedData = concatBytes([digestsSeq, certsSeq, addAttrsSeq]);
  const { signaturesSeq, pubKeySeq } = signBlockSignedData(signedData, material);

  const signer = lengthPrefixed(
    concatBytes([lengthPrefixed(signedData), signaturesSeq, pubKeySeq])
  );
  return lengthPrefixed(signer);
}

function buildV3PairValue(
  topDigest: Uint8Array,
  material: ActiveSigningMaterial,
  minSdkVersion = V3_MIN_SDK_VERSION,
  maxSdkVersion = V3_MAX_SDK_VERSION
): Uint8Array {
  const { digestsSeq, certsSeq } = buildDigestsAndCerts(topDigest, material);
  const minSdkBuf = uint32LeBytes(minSdkVersion);
  const maxSdkBuf = uint32LeBytes(maxSdkVersion);
  const addAttrsSeq = lengthPrefixed(new Uint8Array(0));

  // Per AOSP V3SchemeSigner: minSdkVersion & maxSdkVersion appear inside signedData AND right after it
  const signedData = concatBytes([digestsSeq, certsSeq, minSdkBuf, maxSdkBuf, addAttrsSeq]);
  const { signaturesSeq, pubKeySeq } = signBlockSignedData(signedData, material);

  const signer = lengthPrefixed(
    concatBytes([lengthPrefixed(signedData), minSdkBuf, maxSdkBuf, signaturesSeq, pubKeySeq])
  );
  return lengthPrefixed(signer);
}

export async function signApkFile(
  file: File,
  material: ActiveSigningMaterial,
  options: SignApkOptions
): Promise<SignApkResult> {
  if (!options.enableV1 && !options.enableV2 && !options.enableV3) {
    throw new Error('Aktifkan minimal satu skema tanda tangan (v1, v2, atau v3).');
  }

  const start = performance.now();
  const report = options.onProgress ?? (() => {});
  report(5, 'Membaca struktur APK...');

  const arrayBuffer = await file.arrayBuffer();
  const inputBytes = new Uint8Array(arrayBuffer);
  const parsed = parseApkZip(inputBytes);

  const hasManifest = parsed.entries.some((e) => e.name === 'AndroidManifest.xml');
  const dexCount = parsed.entries.filter((e) => /^classes\d*\.dex$/.test(e.name)).length;

  let baseEntries = options.stripExistingSignatures
    ? parsed.entries.filter((e) => !isV1SignatureFile(e.name))
    : [...parsed.entries];

  let targetSdkBefore: number | undefined;
  let targetSdkAfter: number | undefined;
  let targetSdkUpdated = false;

  if (options.updateTargetSdk && options.targetSdkVersion && options.targetSdkVersion >= 24) {
    const manifestIdx = baseEntries.findIndex((e) => e.name === 'AndroidManifest.xml');
    if (manifestIdx >= 0) {
      report(9, `Memperbarui SDK Target di AndroidManifest.xml (API ${options.targetSdkVersion})...`);
      const manifestRaw = await inflateEntryData(baseEntries[manifestIdx]);
      const patchRes = patchAndroidManifestTargetSdk(manifestRaw, options.targetSdkVersion);
      targetSdkBefore = patchRes.previousTargetSdk;
      targetSdkAfter = patchRes.newTargetSdk;
      if (patchRes.changed) {
        baseEntries[manifestIdx] = await replaceEntryData(
          baseEntries[manifestIdx],
          patchRes.bytes
        );
        targetSdkUpdated = true;
      }
    }
  }

  const schemes: ('v1' | 'v2' | 'v3')[] = [];

  if (options.enableV1) {
    const sigBase = sanitizeSignatureBaseName(
      options.signatureBaseName || material.metadata.alias || 'AED'
    );
    const apkSignedSchemes: number[] = [];
    if (options.enableV2) apkSignedSchemes.push(2);
    if (options.enableV3) apkSignedSchemes.push(3);

    report(12, `Membuat manifest tanda tangan v1 (${sigBase}.RSA)...`);
    const v1Entries = await buildV1SignatureEntries(
      baseEntries,
      material,
      apkSignedSchemes,
      sigBase,
      report
    );
    // Avoid duplicates if stripExistingSignatures was disabled
    const v1Names = new Set(v1Entries.map((e) => e.name.toUpperCase()));
    baseEntries = baseEntries.filter((e) => !v1Names.has(e.name.toUpperCase()));
    baseEntries = [...baseEntries, ...v1Entries];
    schemes.push('v1');
  }

  report(74, options.enableZipAlign ? 'Menyusun ulang & zipalign 4-byte...' : 'Menyusun arsip APK...');
  const writtenZip = writeAlignedApkZip(baseEntries, {
    zipAlign4: options.enableZipAlign,
    pageAlignSo: options.pageAlignSo,
    eocdComment: utf8Encoder.encode(APP_BRAND_SIGNATURE),
  });

  let finalBytes: Uint8Array;
  if (options.enableV2 || options.enableV3) {
    const labelParts = [options.enableV2 ? 'v2' : null, options.enableV3 ? 'v3' : null].filter(Boolean);
    report(84, `Membuat blok APK Signature Scheme ${labelParts.join(' & ')}...`);
    const section1 = writtenZip.bytes.subarray(0, writtenZip.cdOffset);
    const section3 = writtenZip.bytes.subarray(writtenZip.cdOffset, writtenZip.eocdOffset);
    const section4 = writtenZip.bytes.subarray(writtenZip.eocdOffset);

    const topDigest = await computeApkV2ChunkedDigest(section1, section3, section4);
    const pairs: ApkSigningBlockPair[] = [];

    if (options.enableV2) {
      pairs.push({
        id: APK_SIG_SCHEME_V2_ID,
        value: buildV2PairValue(topDigest, material, options.enableV3),
      });
      schemes.push('v2');
    }

    if (options.enableV3) {
      report(92, 'Menambahkan blok APK Signature Scheme v3...');
      pairs.push({
        id: APK_SIG_SCHEME_V3_ID,
        value: buildV3PairValue(topDigest, material),
      });
      schemes.push('v3');
    }

    const signingBlock = buildApkSigningBlock(pairs);
    finalBytes = insertApkSigningBlock(writtenZip, signingBlock);
  } else {
    finalBytes = writtenZip.bytes;
  }

  report(100, 'Selesai');
  const durationMs = performance.now() - start;

  const copyBuf = new ArrayBuffer(finalBytes.byteLength);
  new Uint8Array(copyBuf).set(finalBytes);
  const signedBlob = new Blob([copyBuf], {
    type: 'application/vnd.android.package-archive',
  });

  return {
    signedBlob,
    outputSize: finalBytes.byteLength,
    schemes,
    alignedCount: writtenZip.alignedCount,
    durationMs,
    entryCount: baseEntries.length,
    hasManifest,
    dexCount,
    targetSdkBefore,
    targetSdkAfter,
    targetSdkUpdated,
  };
}

/**
 * Generates a structurally valid minimal unsigned sample APK in memory so users
 * can test the full cryptographic signing, zipalign, and verification workflow immediately.
 */
export function createSampleApkFile(name = 'contoh-aplikasi-release.apk'): File {
  const now = new Date();
  const encoder = new TextEncoder();

  // Minimal valid Android binary XML magic header + metadata payload
  const manifestData = new Uint8Array(64);
  manifestData.set([0x03, 0x00, 0x08, 0x00, 0x40, 0x00, 0x00, 0x00]);
  manifestData.set(encoder.encode('com.contoh.sigpack.sample'), 12);

  // Minimal valid DEX magic header ("dex\n035\0")
  const dexData = new Uint8Array(112);
  dexData.set([0x64, 0x65, 0x78, 0x0a, 0x30, 0x33, 0x35, 0x00]);
  writeUint32LE(dexData, 32, dexData.length);
  writeUint32LE(dexData, 36, 0x70);
  writeUint32LE(dexData, 40, 0x12345678);

  // Minimal resources.arsc table header (intentionally triggers zipalign 4-byte test!)
  const arscData = new Uint8Array(50);
  arscData.set([0x02, 0x00, 0x0c, 0x00, 0x32, 0x00, 0x00, 0x00]);

  const readmeBytes = encoder.encode(
    `File APK contoh untuk pengujian pipeline penandatanganan v1/v2/v3 & zipalign di ${APP_BRAND_SIGNATURE}.\n`
  );
  const iconBytes = new Uint8Array(128).fill(0x55);

  const entries: ZipEntryRaw[] = [
    createStoredEntry('AndroidManifest.xml', manifestData, now),
    createStoredEntry('classes.dex', dexData, now),
    createStoredEntry('resources.arsc', arscData, now),
    createStoredEntry('res/drawable/ic_launcher.bin', iconBytes, now),
    createStoredEntry('assets/info.txt', readmeBytes, now),
  ];

  // Intentionally write unaligned first so signing demonstrates real zipalign
  const zip = writeAlignedApkZip(entries, {
    zipAlign4: false,
    pageAlignSo: false,
    eocdComment: encoder.encode(APP_BRAND_SIGNATURE),
  });

  const buf = new ArrayBuffer(zip.bytes.byteLength);
  new Uint8Array(buf).set(zip.bytes);
  return new File([buf], name, { type: 'application/vnd.android.package-archive' });
}
