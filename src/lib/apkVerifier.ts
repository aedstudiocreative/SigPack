import forge from 'node-forge';
import { ApkInspectionSummary, ExistingSigStatus } from '../types';
import { computeApkV2ChunkedDigest, V2_SIG_ALGO_RSASSA_PKCS1_V1_5_SHA256 } from './apkSigner';
import { parseCertificateFromDer } from './certManager';
import { bytesToBinaryString, readUint32LE } from './format';
import {
  APK_SIG_SCHEME_V2_ID,
  inflateEntryData,
  isV1SignatureFile,
  parseApkZip,
} from './zipBinary';

function readLengthPrefixed(
  buf: Uint8Array,
  offset: number
): { data: Uint8Array; nextOffset: number } {
  if (offset + 4 > buf.length) {
    throw new Error('Blok length-prefixed APK Signature v2 terpotong.');
  }
  const len = readUint32LE(buf, offset);
  const start = offset + 4;
  const end = start + len;
  if (end > buf.length) {
    throw new Error('Panjang data APK Signature v2 melebihi ukuran blok.');
  }
  return { data: buf.subarray(start, end), nextOffset: end };
}

function algoNameFromId(id: number): string {
  switch (id) {
    case 0x0101:
      return 'RSA-PSS SHA-256';
    case 0x0102:
      return 'RSA-PSS SHA-512';
    case 0x0103:
      return 'RSASSA-PKCS1-v1_5 SHA-256';
    case 0x0104:
      return 'RSASSA-PKCS1-v1_5 SHA-512';
    case 0x0201:
      return 'ECDSA P-256 SHA-256';
    case 0x0202:
      return 'ECDSA P-521 SHA-512';
    case 0x0301:
      return 'DSA SHA-256';
    default:
      return `0x${id.toString(16)}`;
  }
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export async function inspectAndVerifyApk(file: File): Promise<ApkInspectionSummary> {
  const ab = await file.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const parsed = parseApkZip(bytes);

  const hasAndroidManifest = parsed.entries.some((e) => e.name === 'AndroidManifest.xml');
  const hasResourcesArsc = parsed.entries.some((e) => e.name === 'resources.arsc');
  const dexCount = parsed.entries.filter((e) => /^classes\d*\.dex$/.test(e.name)).length;

  const abiSet = new Set<string>();
  for (const e of parsed.entries) {
    const m = e.name.match(/^lib\/([^/]+)\//);
    if (m) abiSet.add(m[1]);
  }

  // Zipalign 4-byte check on stored non-directory files
  let unalignedCount = 0;
  const unalignedSamples: string[] = [];
  for (const e of parsed.entries) {
    if (e.method === 0 && !e.name.endsWith('/') && e.compressedSize > 0) {
      if (e.localDataOffset % 4 !== 0) {
        unalignedCount++;
        if (unalignedSamples.length < 5) unalignedSamples.push(e.name);
      }
    }
  }

  const signerCerts: ApkInspectionSummary['signerCerts'] = [];

  // v1 inspection
  const v1Files = parsed.entries
    .filter((e) => isV1SignatureFile(e.name))
    .map((e) => e.name);
  const hasManifestMf = parsed.entries.some((e) => e.name.toUpperCase() === 'META-INF/MANIFEST.MF');
  const sfEntries = parsed.entries.filter(
    (e) => e.name.startsWith('META-INF/') && e.name.toUpperCase().endsWith('.SF')
  );
  const sigBlockEntries = parsed.entries.filter(
    (e) =>
      e.name.startsWith('META-INF/') &&
      /\.(RSA|DSA|EC)$/i.test(e.name)
  );
  const hasV1Signature = hasManifestMf && sfEntries.length > 0 && sigBlockEntries.length > 0;
  let v1Valid: boolean | null = null;
  let v1Error: string | undefined;

  if (hasV1Signature) {
    try {
      const rsaEntry = sigBlockEntries[0];
      const rsaBytes = await inflateEntryData(rsaEntry);
      const asn1 = forge.asn1.fromDer(
        forge.util.createBuffer(bytesToBinaryString(rsaBytes), 'raw')
      );
      const p7 = forge.pkcs7.messageFromAsn1(asn1) as forge.pkcs7.PkcsSignedData;
      const certs = p7.certificates ?? [];
      if (certs.length > 0) {
        const leafDerStr = forge.asn1
          .toDer(forge.pki.certificateToAsn1(certs[0]))
          .getBytes();
        const leafDer = new Uint8Array(leafDerStr.length);
        for (let i = 0; i < leafDerStr.length; i++) leafDer[i] = leafDerStr.charCodeAt(i);
        const parsedCert = parseCertificateFromDer(leafDer);
        signerCerts.push({ scheme: 'v1', ...parsedCert });
        v1Valid = true;
      } else {
        v1Valid = false;
        v1Error = 'Sertifikat tidak ditemukan di dalam blok PKCS#7.';
      }
    } catch (err) {
      v1Valid = false;
      v1Error = err instanceof Error ? err.message : 'Gagal membaca tanda tangan v1.';
    }
  }

  // v2 inspection & cryptographic verification
  const v2Pair = parsed.signingBlockPairs.find((p) => p.id === APK_SIG_SCHEME_V2_ID);
  const hasV2Signature = Boolean(v2Pair);
  let v2Valid: boolean | null = null;
  let v2Error: string | undefined;
  const v2AlgorithmNames: string[] = [];

  if (v2Pair && parsed.signingBlockOffset !== null) {
    try {
      const signersSeq = readLengthPrefixed(v2Pair.value, 0).data;
      const signer = readLengthPrefixed(signersSeq, 0).data;

      let cursor = 0;
      const signedDataPart = readLengthPrefixed(signer, cursor);
      cursor = signedDataPart.nextOffset;
      const signaturesPart = readLengthPrefixed(signer, cursor);
      cursor = signaturesPart.nextOffset;
      const pubKeyPart = readLengthPrefixed(signer, cursor);

      // Parse signedData: digests, certificates, additionalAttributes
      let sdCursor = 0;
      const digestsSeq = readLengthPrefixed(signedDataPart.data, sdCursor);
      sdCursor = digestsSeq.nextOffset;
      const certsSeq = readLengthPrefixed(signedDataPart.data, sdCursor);

      // Read first certificate
      if (certsSeq.data.length > 0) {
        const firstCertDer = readLengthPrefixed(certsSeq.data, 0).data;
        const parsedCert = parseCertificateFromDer(firstCertDer);
        signerCerts.push({ scheme: 'v2', ...parsedCert });
      }

      // Compute actual chunked digest of section1 (before signing block), section3 (CD), section4 (EOCD)
      const section1 = bytes.subarray(0, parsed.signingBlockOffset);
      const section3 = bytes.subarray(parsed.cdOffset, parsed.eocdOffset);
      const section4 = bytes.subarray(parsed.eocdOffset);
      const actualDigest = await computeApkV2ChunkedDigest(section1, section3, section4);

      // Check digests
      let dCursor = 0;
      let digestMatched = false;
      while (dCursor < digestsSeq.data.length) {
        const entry = readLengthPrefixed(digestsSeq.data, dCursor);
        dCursor = entry.nextOffset;
        const algoId = readUint32LE(entry.data, 0);
        const algoLabel = algoNameFromId(algoId);
        if (!v2AlgorithmNames.includes(algoLabel)) v2AlgorithmNames.push(algoLabel);
        const storedDigest = readLengthPrefixed(entry.data, 4).data;
        if (
          algoId === V2_SIG_ALGO_RSASSA_PKCS1_V1_5_SHA256 &&
          equalBytes(storedDigest, actualDigest)
        ) {
          digestMatched = true;
        }
      }

      // Verify RSA signature over signedData
      let sigVerified = false;
      let sCursor = 0;
      while (sCursor < signaturesPart.data.length) {
        const sEntry = readLengthPrefixed(signaturesPart.data, sCursor);
        sCursor = sEntry.nextOffset;
        const algoId = readUint32LE(sEntry.data, 0);
        const sigBytes = readLengthPrefixed(sEntry.data, 4).data;
        if (algoId === V2_SIG_ALGO_RSASSA_PKCS1_V1_5_SHA256) {
          const pubAsn1 = forge.asn1.fromDer(
            forge.util.createBuffer(bytesToBinaryString(pubKeyPart.data), 'raw')
          );
          const pubKey = forge.pki.publicKeyFromAsn1(pubAsn1) as forge.pki.rsa.PublicKey;
          const md = forge.md.sha256.create();
          md.update(bytesToBinaryString(signedDataPart.data), 'raw');
          sigVerified = pubKey.verify(
            md.digest().getBytes(),
            bytesToBinaryString(sigBytes)
          );
        }
      }

      if (!digestMatched) {
        v2Valid = false;
        v2Error = 'Digest file APK tidak cocok dengan tanda tangan v2 (file mungkin telah diubah).';
      } else if (!sigVerified) {
        v2Valid = false;
        v2Error = 'Verifikasi tanda tangan RSA v2 gagal terhadap public key.';
      } else {
        v2Valid = true;
      }
    } catch (err) {
      v2Valid = false;
      v2Error = err instanceof Error ? err.message : 'Gagal memverifikasi blok v2.';
    }
  }

  const entriesPreview = parsed.entries.slice(0, 60).map((e) => ({
    name: e.name,
    method: e.method,
    compressedSize: e.compressedSize,
    uncompressedSize: e.uncompressedSize,
    aligned4: e.method !== 0 || e.name.endsWith('/') || e.compressedSize === 0 || e.localDataOffset % 4 === 0,
  }));

  return {
    fileName: file.name,
    fileSize: file.size,
    totalEntries: parsed.entries.length,
    hasAndroidManifest,
    hasResourcesArsc,
    dexCount,
    abis: Array.from(abiSet).sort(),
    hasV1Signature,
    v1Valid,
    v1SignatureFiles: v1Files,
    hasV2Signature,
    v2Valid,
    v2AlgorithmNames,
    v2Error,
    v1Error,
    isAligned4: unalignedCount === 0,
    unalignedCount,
    unalignedSamples,
    signerCerts,
    entriesPreview,
  };
}

/**
 * Fast signature presence check for queued APK rows.
 */
export async function quickInspectApkForQueue(file: File): Promise<{
  existingSigStatus: ExistingSigStatus;
  entryCount: number;
  hasManifest: boolean;
  dexCount: number;
}> {
  try {
    const ab = await file.arrayBuffer();
    const parsed = parseApkZip(new Uint8Array(ab));
    const hasManifest = parsed.entries.some((e) => e.name === 'AndroidManifest.xml');
    const dexCount = parsed.entries.filter((e) => /^classes\d*\.dex$/.test(e.name)).length;

    const hasManifestMf = parsed.entries.some(
      (e) => e.name.toUpperCase() === 'META-INF/MANIFEST.MF'
    );
    const hasSf = parsed.entries.some(
      (e) => e.name.startsWith('META-INF/') && e.name.toUpperCase().endsWith('.SF')
    );
    const hasV1 = hasManifestMf && hasSf;
    const hasV2 = parsed.signingBlockPairs.some((p) => p.id === APK_SIG_SCHEME_V2_ID);

    let existingSigStatus: ExistingSigStatus = 'unsigned';
    if (hasV1 && hasV2) existingSigStatus = 'signed_v1_v2';
    else if (hasV2) existingSigStatus = 'signed_v2';
    else if (hasV1) existingSigStatus = 'signed_v1';

    return {
      existingSigStatus,
      entryCount: parsed.entries.length,
      hasManifest,
      dexCount,
    };
  } catch {
    return {
      existingSigStatus: 'invalid',
      entryCount: 0,
      hasManifest: false,
      dexCount: 0,
    };
  }
}
