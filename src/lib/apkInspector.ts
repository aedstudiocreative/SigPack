import { ActiveSigningMaterial } from './certManager';
import { signApkFile, SignApkResult } from './apkSigner';
import {
  FullManifestInfo,
  inspectAndroidManifestFull,
  ManifestPatchRequest,
  patchAndroidManifestFull,
} from './axmlPatcher';
import {
  APK_SIG_SCHEME_V2_ID,
  APK_SIG_SCHEME_V3_ID,
  createStoredEntry,
  inflateEntryData,
  isV1SignatureFile,
  parseApkZip,
  ParsedApkZip,
  replaceEntryData,
  writeAlignedApkZip,
  ZipEntryRaw,
} from './zipBinary';

export type ApkEntryCategory =
  | 'dex'
  | 'native'
  | 'resources'
  | 'assets'
  | 'meta'
  | 'manifest'
  | 'other';

export interface InspectorEntryItem {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  aligned4: boolean;
  category: ApkEntryCategory;
  isDir: boolean;
  isTextExtension: boolean;
  isSignatureFile: boolean;
}

export interface CategoryStat {
  category: ApkEntryCategory;
  count: number;
  uncompressedSize: number;
  compressedSize: number;
  percent: number;
}

export interface AbiStat {
  abi: string;
  count: number;
  uncompressedSize: number;
}

export interface ApkInspectorReport {
  fileName: string;
  fileSize: number;
  totalEntries: number;
  totalUncompressedSize: number;
  totalCompressedSize: number;
  dexCount: number;
  hasV1: boolean;
  hasV2: boolean;
  hasV3: boolean;
  manifest: FullManifestInfo | null;
  categories: CategoryStat[];
  abis: AbiStat[];
  largestFiles: InspectorEntryItem[];
  entries: InspectorEntryItem[];
  parsedZip: ParsedApkZip;
}

export interface PendingEntryReplacement {
  name: string;
  bytes: Uint8Array;
  sourceLabel: string;
  isNew: boolean;
}

export interface RebuildAndSignParams {
  report: ApkInspectorReport;
  manifestPatch: ManifestPatchRequest | null;
  replacements: Map<string, PendingEntryReplacement>;
  deletions: Set<string>;
  renames?: Map<string, string>;
  material: ActiveSigningMaterial;
  signingOptions: {
    enableV1: boolean;
    enableV2: boolean;
    enableV3: boolean;
    enableZipAlign: boolean;
    pageAlignSo: boolean;
    stripExistingSignatures: boolean;
    signatureBaseName?: string;
  };
  outputFileName: string;
  onProgress?: (progress: number, stage: string) => void;
}

export interface RebuildAndSignResult extends SignApkResult {
  outputFileName: string;
  appliedManifestChanges: string[];
  replacedCount: number;
  addedCount: number;
  deletedCount: number;
  renamedCount: number;
}

const utf8Encoder = new TextEncoder();

export function normalizeFolderPath(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+/, '');
  if (!cleaned) return '';
  return cleaned.endsWith('/') ? cleaned : `${cleaned}/`;
}

const TEXT_EXT_RE = /\.(txt|json|properties|cfg|conf|ini|md|csv|tsv|html|htm|js|mjs|css|svg|MF|SF|pem|crt|cer|yml|yaml|toml|pro|version|kotlin_module|xml)$/i;

export function categorizeApkEntry(name: string): ApkEntryCategory {
  if (name === 'AndroidManifest.xml') return 'manifest';
  if (/^classes\d*\.dex$/i.test(name)) return 'dex';
  if (name.startsWith('lib/')) return 'native';
  if (name.startsWith('assets/')) return 'assets';
  if (name.startsWith('res/') || name === 'resources.arsc') return 'resources';
  if (name.startsWith('META-INF/')) return 'meta';
  return 'other';
}

export function isLikelyBinaryAxml(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = view.getUint16(0, true);
  const headerSize = view.getUint16(2, true);
  return type === 0x0003 && headerSize === 0x0008;
}

export function isLikelyBinaryContent(bytes: Uint8Array): boolean {
  if (isLikelyBinaryAxml(bytes)) return true;
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

export async function analyzeApkForInspector(file: File): Promise<ApkInspectorReport> {
  const ab = await file.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const parsedZip = parseApkZip(bytes);

  const catTotals = new Map<ApkEntryCategory, { count: number; unc: number; cmp: number }>();
  const abiTotals = new Map<string, { count: number; unc: number }>();

  let totalUncompressedSize = 0;
  let totalCompressedSize = 0;
  let dexCount = 0;

  const entries: InspectorEntryItem[] = parsedZip.entries.map((e) => {
    const isDir = e.name.endsWith('/');
    const category = categorizeApkEntry(e.name);
    if (!isDir) {
      totalUncompressedSize += e.uncompressedSize;
      totalCompressedSize += e.compressedSize;
      if (category === 'dex') dexCount++;

      const curCat = catTotals.get(category) ?? { count: 0, unc: 0, cmp: 0 };
      curCat.count++;
      curCat.unc += e.uncompressedSize;
      curCat.cmp += e.compressedSize;
      catTotals.set(category, curCat);

      const abiMatch = e.name.match(/^lib\/([^/]+)\//);
      if (abiMatch) {
        const abi = abiMatch[1];
        const curAbi = abiTotals.get(abi) ?? { count: 0, unc: 0 };
        curAbi.count++;
        curAbi.unc += e.uncompressedSize;
        abiTotals.set(abi, curAbi);
      }
    }

    const aligned4 =
      e.method !== 0 || isDir || e.compressedSize === 0 || e.localDataOffset % 4 === 0;

    return {
      name: e.name,
      method: e.method,
      compressedSize: e.compressedSize,
      uncompressedSize: e.uncompressedSize,
      aligned4,
      category,
      isDir,
      isTextExtension: !isDir && TEXT_EXT_RE.test(e.name),
      isSignatureFile: isV1SignatureFile(e.name),
    };
  });

  const denom = Math.max(1, totalUncompressedSize);
  const categories: CategoryStat[] = Array.from(catTotals.entries())
    .map(([category, v]) => ({
      category,
      count: v.count,
      uncompressedSize: v.unc,
      compressedSize: v.cmp,
      percent: Math.round((v.unc / denom) * 1000) / 10,
    }))
    .sort((a, b) => b.uncompressedSize - a.uncompressedSize);

  const abis: AbiStat[] = Array.from(abiTotals.entries())
    .map(([abi, v]) => ({ abi, count: v.count, uncompressedSize: v.unc }))
    .sort((a, b) => b.uncompressedSize - a.uncompressedSize);

  const largestFiles = entries
    .filter((e) => !e.isDir)
    .slice()
    .sort((a, b) => b.uncompressedSize - a.uncompressedSize)
    .slice(0, 10);

  const hasManifestMf = parsedZip.entries.some((e) => e.name.toUpperCase() === 'META-INF/MANIFEST.MF');
  const hasSf = parsedZip.entries.some(
    (e) => e.name.startsWith('META-INF/') && e.name.toUpperCase().endsWith('.SF')
  );
  const hasV1 = hasManifestMf && hasSf;
  const hasV2 = parsedZip.signingBlockPairs.some((p) => p.id === APK_SIG_SCHEME_V2_ID);
  const hasV3 = parsedZip.signingBlockPairs.some((p) => p.id === APK_SIG_SCHEME_V3_ID);

  let manifest: FullManifestInfo | null = null;
  const manifestEntry = parsedZip.entries.find((e) => e.name === 'AndroidManifest.xml');
  if (manifestEntry) {
    try {
      const raw = await inflateEntryData(manifestEntry);
      manifest = inspectAndroidManifestFull(raw);
    } catch {
      manifest = null;
    }
  }

  return {
    fileName: file.name,
    fileSize: file.size,
    totalEntries: entries.length,
    totalUncompressedSize,
    totalCompressedSize,
    dexCount,
    hasV1,
    hasV2,
    hasV3,
    manifest,
    categories,
    abis,
    largestFiles,
    entries,
    parsedZip,
  };
}

export async function readApkEntryBytes(
  parsedZip: ParsedApkZip,
  entryName: string
): Promise<Uint8Array> {
  const entry = parsedZip.entries.find((e) => e.name === entryName);
  if (!entry) {
    throw new Error(`Entri "${entryName}" tidak ditemukan di dalam APK.`);
  }
  return inflateEntryData(entry);
}

export async function rebuildAndSignApk(
  params: RebuildAndSignParams
): Promise<RebuildAndSignResult> {
  const {
    report,
    manifestPatch,
    replacements,
    deletions,
    renames,
    material,
    signingOptions,
    outputFileName,
    onProgress,
  } = params;

  const progress = onProgress ?? (() => {});
  progress(5, 'Menyiapkan perubahan entri APK...');

  let appliedManifestChanges: string[] = [];
  let replacedCount = 0;
  let addedCount = 0;
  let deletedCount = 0;
  let renamedCount = 0;

  const nextEntries: ZipEntryRaw[] = [];
  const handledReplacementNames = new Set<string>();

  for (const original of report.parsedZip.entries) {
    // Strip old v1 signature entries if signing options request it
    if (signingOptions.stripExistingSignatures && isV1SignatureFile(original.name)) {
      continue;
    }

    // Never allow deleting AndroidManifest.xml
    if (original.name !== 'AndroidManifest.xml' && deletions.has(original.name)) {
      deletedCount++;
      continue;
    }

    let entryToPush: ZipEntryRaw = original;
    const rep = replacements.get(original.name);
    if (rep) {
      handledReplacementNames.add(original.name);
      replacedCount++;
      entryToPush = await replaceEntryData(original, rep.bytes);
    } else if (original.name === 'AndroidManifest.xml' && manifestPatch) {
      const rawManifest = await inflateEntryData(original);
      const patched = patchAndroidManifestFull(rawManifest, manifestPatch);
      if (patched.changed) {
        appliedManifestChanges = patched.changes;
        entryToPush = await replaceEntryData(original, patched.bytes);
      }
    }

    const renamedTo =
      original.name !== 'AndroidManifest.xml' ? renames?.get(original.name) : undefined;
    if (renamedTo && renamedTo !== original.name) {
      entryToPush = {
        ...entryToPush,
        name: renamedTo,
        nameBytes: utf8Encoder.encode(renamedTo),
      };
      renamedCount++;
    }

    nextEntries.push(entryToPush);
  }

  // Append newly added entries (files and explicit folder entries)
  for (const [name, rep] of replacements.entries()) {
    if (handledReplacementNames.has(name) || deletions.has(name)) continue;
    if (name.endsWith('/')) {
      nextEntries.push(createStoredEntry(name, new Uint8Array(0)));
      addedCount++;
      continue;
    }
    const baseEntry = createStoredEntry(name, rep.bytes);
    const shouldCompress = TEXT_EXT_RE.test(name) || /\.(dex|js|css|json|txt)$/i.test(name);
    if (shouldCompress) {
      nextEntries.push(
        await replaceEntryData({ ...baseEntry, method: 8 }, rep.bytes)
      );
    } else {
      nextEntries.push(baseEntry);
    }
    addedCount++;
  }

  progress(22, 'Menyusun ulang arsip APK...');
  const rebuiltZip = writeAlignedApkZip(nextEntries, {
    zipAlign4: signingOptions.enableZipAlign,
    pageAlignSo: signingOptions.pageAlignSo,
    eocdComment: report.parsedZip.eocdComment,
  });

  const tempCopy = new Uint8Array(rebuiltZip.bytes.byteLength);
  tempCopy.set(rebuiltZip.bytes);
  const rebuiltFile = new File([tempCopy], outputFileName, {
    type: 'application/vnd.android.package-archive',
  });

  const signRes = await signApkFile(rebuiltFile, material, {
    enableV1: signingOptions.enableV1,
    enableV2: signingOptions.enableV2,
    enableV3: signingOptions.enableV3,
    enableZipAlign: signingOptions.enableZipAlign,
    pageAlignSo: signingOptions.pageAlignSo,
    stripExistingSignatures: true,
    updateTargetSdk: false, // Already handled by explicit manifest patch above
    signatureBaseName: signingOptions.signatureBaseName,
    onProgress: (p, label) => {
      const scaled = 25 + Math.round((p / 100) * 75);
      progress(scaled, label);
    },
  });

  return {
    ...signRes,
    outputFileName,
    appliedManifestChanges,
    replacedCount,
    addedCount,
    deletedCount,
    renamedCount,
  };
}
