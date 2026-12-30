import JSZip from 'jszip';
import {
  ApkQueueItem,
  DirHandleLike,
  SigningHistoryEntry,
  SigningOptions,
  ThemeMode,
} from '../types';
import {
  APP_BRAND_SIGNATURE,
  ensureSigPackFileName,
  ensureSigPackFolderName,
} from './format';

const STORAGE_OPTIONS_KEY = 'sigpack_options_v1';
const STORAGE_HISTORY_KEY = 'sigpack_history_v1';
const STORAGE_THEME_KEY = 'sigpack_theme_v1';

export const DEFAULT_SIGNING_OPTIONS: SigningOptions = {
  enableV1: true,
  enableV2: true,
  enableV3: true,
  enableZipAlign: true,
  pageAlignSo: true,
  stripExistingSignatures: true,
  overwriteExisting: true,
  updateTargetSdk: false,
  targetSdkVersion: 36,
  signatureBaseName: 'AED',
  filenamePattern: '{name}-SigPack-signed.apk',
  zipFolderName: 'SigPack-apk-ditandatangani',
  zipArchiveName: 'SigPack-hasil-signing-apk.zip',
  outputMode: 'zip',
  autoSaveToFolder: true,
};

export function loadThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_THEME_KEY);
    if (raw === 'dark' || raw === 'light') return raw;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  } catch {
    return 'light';
  }
}

export function saveThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(STORAGE_THEME_KEY, mode);
  } catch {
    // ignore storage quota failures
  }
}

export function loadSigningOptions(): SigningOptions {
  try {
    const raw = localStorage.getItem(STORAGE_OPTIONS_KEY);
    if (!raw) return DEFAULT_SIGNING_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<SigningOptions>;
    const merged: SigningOptions = { ...DEFAULT_SIGNING_OPTIONS, ...parsed };

    // Migrate old default names without "SigPack" tag
    if (merged.filenamePattern === '{name}-signed.apk') {
      merged.filenamePattern = DEFAULT_SIGNING_OPTIONS.filenamePattern;
    }
    if (!merged.zipFolderName || merged.zipFolderName === 'apk-ditandatangani') {
      merged.zipFolderName = DEFAULT_SIGNING_OPTIONS.zipFolderName;
    }
    if (!merged.zipArchiveName || merged.zipArchiveName === 'hasil-signing-apk.zip') {
      merged.zipArchiveName = DEFAULT_SIGNING_OPTIONS.zipArchiveName;
    }
    return merged;
  } catch {
    return DEFAULT_SIGNING_OPTIONS;
  }
}

export function saveSigningOptions(options: SigningOptions): void {
  try {
    localStorage.setItem(STORAGE_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // ignore storage quota failures
  }
}

export function loadSigningHistory(): SigningHistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
  } catch {
    return [];
  }
}

export function saveSigningHistory(history: SigningHistoryEntry[]): void {
  try {
    localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(history.slice(0, 50)));
  } catch {
    // ignore storage quota failures
  }
}

interface SigPackNativeBridge {
  isAvailable(): boolean;
  supportsFolderPicker?(): boolean;
  pickOutputFolder?(): void;
  pickInputApkFolder?(): void;
  readInputFileChunk?(fileId: string, maxBytes: number): string;
  releaseInputFile?(fileId: string): void;
  getPickedOutputFolderName?(): string;
  clearPickedOutputFolder?(): void;
  beginSaveToPickedFolder?(
    fileName: string,
    mimeType: string,
    subfolder: string,
    overwrite: boolean
  ): string;
  beginSave(fileName: string, mimeType: string, subfolder: string): string;
  writeChunk(transferId: string, base64Chunk: string): boolean;
  finishSave(transferId: string): string;
  abortSave(transferId: string): void;
}

function getNativeBridge(): SigPackNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { SigPackNative?: SigPackNativeBridge }).SigPackNative;
  try {
    if (bridge && typeof bridge.isAvailable === 'function' && bridge.isAvailable()) {
      return bridge;
    }
  } catch {
    return null;
  }
  return null;
}

export function isNativeAndroidApp(): boolean {
  if (getNativeBridge()) return true;
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function isNativeFolderPickerSupported(): boolean {
  const bridge = getNativeBridge();
  return Boolean(
    bridge &&
      typeof bridge.supportsFolderPicker === 'function' &&
      bridge.supportsFolderPicker() &&
      typeof bridge.pickOutputFolder === 'function' &&
      typeof bridge.beginSaveToPickedFolder === 'function'
  );
}

export function isDirectoryPickerSupported(): boolean {
  if (isNativeFolderPickerSupported()) return true;
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as Record<string, unknown>).showDirectoryPicker === 'function'
  );
}

export function isRunningInIframe(): boolean {
  if (isNativeAndroidApp()) return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function makeNativeDirHandle(folderName: string): DirHandleLike {
  return {
    name: folderName,
    __isNativeSaf: true,
    getFileHandle: async () => {
      throw new Error('Gunakan writeBlobToDirectory untuk folder Android.');
    },
    getDirectoryHandle: async () => {
      throw new Error('Gunakan writeBlobToDirectory untuk folder Android.');
    },
  } as DirHandleLike & { __isNativeSaf?: boolean };
}

export function loadSavedNativeOutputFolderHandle(): DirHandleLike | null {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getPickedOutputFolderName !== 'function') return null;
  try {
    const name = bridge.getPickedOutputFolderName();
    return name && name.trim() ? makeNativeDirHandle(name.trim()) : null;
  } catch {
    return null;
  }
}

export function clearNativeOutputFolder(): void {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.clearPickedOutputFolder !== 'function') return;
  try {
    bridge.clearPickedOutputFolder();
  } catch {
    // ignore
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function streamBlobToNativeTransfer(
  bridge: SigPackNativeBridge,
  transferId: string,
  blob: Blob
): Promise<string> {
  if (!transferId || transferId.startsWith('ERROR:')) {
    throw new Error(
      transferId ? transferId.slice('ERROR:'.length) : 'Gagal menyimpan file ke penyimpanan perangkat.'
    );
  }

  try {
    const CHUNK_SIZE = 512 * 1024; // 512 KB per bridge call
    for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
      const slice = blob.slice(offset, Math.min(offset + CHUNK_SIZE, blob.size));
      const ab = await slice.arrayBuffer();
      const b64 = uint8ToBase64(new Uint8Array(ab));
      const ok = bridge.writeChunk(transferId, b64);
      if (!ok) {
        throw new Error('Gagal menulis potongan data ke penyimpanan perangkat.');
      }
    }

    const result = bridge.finishSave(transferId);
    if (!result || result.startsWith('ERROR:')) {
      throw new Error(
        result ? result.slice('ERROR:'.length) : 'Gagal menyelesaikan penyimpanan file.'
      );
    }
    return result.startsWith('OK:') ? result.slice(3) : result;
  } catch (err) {
    try {
      bridge.abortSave(transferId);
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function pickOutputDirectory(): Promise<{
  handle: DirHandleLike | null;
  error?: string;
  restricted?: boolean;
}> {
  if (isNativeFolderPickerSupported()) {
    const bridge = getNativeBridge()!;
    return new Promise((resolve) => {
      const win = window as unknown as {
        __sigpackOnOutputFolderPicked?: (payload: {
          name?: string;
          cancelled?: boolean;
          error?: string;
        }) => void;
      };

      const prevHandler = win.__sigpackOnOutputFolderPicked;
      win.__sigpackOnOutputFolderPicked = (payload) => {
        win.__sigpackOnOutputFolderPicked = prevHandler;
        if (payload?.cancelled) {
          resolve({ handle: null });
          return;
        }
        if (payload?.error || !payload?.name) {
          resolve({
            handle: null,
            error: payload?.error || 'Gagal memilih folder tujuan di perangkat.',
          });
          return;
        }
        resolve({ handle: makeNativeDirHandle(payload.name) });
      };

      try {
        bridge.pickOutputFolder!();
      } catch (err) {
        win.__sigpackOnOutputFolderPicked = prevHandler;
        resolve({
          handle: null,
          error:
            err instanceof Error
              ? err.message
              : 'Tidak dapat membuka pemilih folder Android.',
        });
      }
    });
  }

  if (!isDirectoryPickerSupported()) {
    return {
      handle: null,
      restricted: true,
      error:
        'Browser ini belum mendukung pemilihan folder langsung (gunakan Chrome, Edge, atau Brave). Gunakan mode Arsip ZIP untuk mengunduh semua hasil sekaligus.',
    };
  }

  try {
    const picker = (window as unknown as {
      showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<DirHandleLike>;
    }).showDirectoryPicker;
    const handle = await picker({ mode: 'readwrite' });
    return { handle };
  } catch (err) {
    const domErr = err as { name?: string; message?: string };
    if (domErr?.name === 'AbortError') {
      return { handle: null };
    }
    if (domErr?.name === 'SecurityError' || isRunningInIframe()) {
      return {
        handle: null,
        restricted: true,
        error:
          'Akses folder lokal dibatasi di dalam frame pratinjau. Anda tetap dapat mengunduh semua APK dalam satu arsip ZIP, atau buka aplikasi di tab baru untuk menyimpan langsung ke folder komputer.',
      };
    }
    return {
      handle: null,
      error: domErr?.message || 'Gagal membuka pemilih folder tujuan.',
    };
  }
}

export async function pickNativeInputApkFolder(): Promise<{
  files: File[];
  folderName?: string;
  cancelled?: boolean;
  error?: string;
}> {
  const bridge = getNativeBridge();
  if (
    !bridge ||
    typeof bridge.pickInputApkFolder !== 'function' ||
    typeof bridge.readInputFileChunk !== 'function'
  ) {
    return { files: [], error: 'Pemilih folder APK native tidak tersedia.' };
  }

  return new Promise((resolve) => {
    const win = window as unknown as {
      __sigpackOnInputFolderPicked?: (payload: {
        folderName?: string;
        files?: Array<{ id: string; name: string; size: number }>;
        cancelled?: boolean;
        error?: string;
      }) => void;
    };

    const prevHandler = win.__sigpackOnInputFolderPicked;
    win.__sigpackOnInputFolderPicked = async (payload) => {
      win.__sigpackOnInputFolderPicked = prevHandler;
      if (payload?.cancelled) {
        resolve({ files: [], cancelled: true });
        return;
      }
      if (payload?.error) {
        resolve({ files: [], error: payload.error });
        return;
      }

      const entries = payload?.files ?? [];
      const loadedFiles: File[] = [];

      for (const entry of entries) {
        try {
          const chunks: Uint8Array[] = [];
          while (true) {
            const resp = bridge.readInputFileChunk!(entry.id, 512 * 1024);
            if (!resp || resp.startsWith('ERROR:')) {
              throw new Error(
                resp ? resp.slice('ERROR:'.length) : `Gagal membaca ${entry.name}`
              );
            }
            if (resp.startsWith('EOF:')) {
              break;
            }
            if (resp.startsWith('DATA:')) {
              chunks.push(base64ToUint8(resp.slice(5)));
            } else {
              break;
            }
          }
          const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
          const merged = new Uint8Array(totalLen);
          let pos = 0;
          for (const c of chunks) {
            merged.set(c, pos);
            pos += c.byteLength;
          }
          loadedFiles.push(
            new File([merged], entry.name, {
              type: 'application/vnd.android.package-archive',
            })
          );
        } catch (err) {
          resolve({
            files: loadedFiles,
            folderName: payload?.folderName,
            error:
              err instanceof Error
                ? err.message
                : `Gagal membaca file ${entry.name}.`,
          });
          return;
        } finally {
          try {
            bridge.releaseInputFile?.(entry.id);
          } catch {
            // ignore
          }
        }
      }

      resolve({ files: loadedFiles, folderName: payload?.folderName });
    };

    try {
      bridge.pickInputApkFolder!();
    } catch (err) {
      win.__sigpackOnInputFolderPicked = prevHandler;
      resolve({
        files: [],
        error:
          err instanceof Error
            ? err.message
            : 'Tidak dapat membuka pemilih folder APK.',
      });
    }
  });
}

async function resolveUniqueFileName(
  dirHandle: DirHandleLike,
  desiredName: string,
  overwrite: boolean
): Promise<string> {
  if (overwrite) return desiredName;
  const dotIdx = desiredName.lastIndexOf('.');
  const base = dotIdx > 0 ? desiredName.slice(0, dotIdx) : desiredName;
  const ext = dotIdx > 0 ? desiredName.slice(dotIdx) : '';

  for (let i = 0; i < 100; i++) {
    const candidate = i === 0 ? desiredName : `${base}-${i}${ext}`;
    try {
      await dirHandle.getFileHandle(candidate, { create: false });
      // File exists, try next suffix
    } catch {
      return candidate;
    }
  }
  return `${base}-${Date.now()}${ext}`;
}

export async function writeBlobToDirectory(
  dirHandle: DirHandleLike,
  subfolderName: string | null,
  fileName: string,
  blob: Blob,
  overwrite: boolean
): Promise<string> {
  const lower = fileName.toLowerCase();
  const taggedFileName = lower.endsWith('.zip')
    ? ensureSigPackFileName(fileName, '.zip')
    : lower.endsWith('.apk')
      ? ensureSigPackFileName(fileName, '.apk')
      : fileName;
  const taggedSub =
    subfolderName && subfolderName.trim()
      ? ensureSigPackFolderName(subfolderName)
      : '';

  if ((dirHandle as DirHandleLike & { __isNativeSaf?: boolean }).__isNativeSaf) {
    const bridge = getNativeBridge();
    if (!bridge || typeof bridge.beginSaveToPickedFolder !== 'function') {
      throw new Error('Bridge penyimpanan folder Android tidak tersedia.');
    }
    const mimeType =
      blob.type ||
      (taggedFileName.toLowerCase().endsWith('.apk')
        ? 'application/vnd.android.package-archive'
        : taggedFileName.toLowerCase().endsWith('.zip')
          ? 'application/zip'
          : 'application/octet-stream');
    const transferId = bridge.beginSaveToPickedFolder(
      taggedFileName,
      mimeType,
      taggedSub,
      overwrite
    );
    return streamBlobToNativeTransfer(bridge, transferId, blob);
  }

  if (typeof dirHandle.requestPermission === 'function') {
    const current =
      typeof dirHandle.queryPermission === 'function'
        ? await dirHandle.queryPermission({ mode: 'readwrite' })
        : 'prompt';
    if (current !== 'granted') {
      const next = await dirHandle.requestPermission({ mode: 'readwrite' });
      if (next !== 'granted') {
        throw new Error('Izin tulis ke folder tujuan ditolak oleh pengguna.');
      }
    }
  }

  let targetDir = dirHandle;
  if (taggedSub) {
    targetDir = await dirHandle.getDirectoryHandle(taggedSub, { create: true });
  }

  const finalName = await resolveUniqueFileName(targetDir, taggedFileName, overwrite);
  const fileHandle = await targetDir.getFileHandle(finalName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();

  return taggedSub ? `${dirHandle.name}/${taggedSub}/${finalName}` : `${dirHandle.name}/${finalName}`;
}

export interface SaveDownloadResult {
  savedPath: string | null;
  isNative: boolean;
}

export async function triggerBlobDownload(
  blob: Blob,
  fileName: string,
  subfolder = 'SigPack'
): Promise<SaveDownloadResult> {
  const lower = fileName.toLowerCase();
  const isSignedArtifact = lower.endsWith('.apk') || lower.endsWith('.zip');
  const finalFileName = lower.endsWith('.apk')
    ? ensureSigPackFileName(fileName, '.apk')
    : lower.endsWith('.zip')
      ? ensureSigPackFileName(fileName, '.zip')
      : fileName;
  const finalSubfolder = ensureSigPackFolderName(subfolder || 'SigPack');

  const bridge = getNativeBridge();
  if (bridge) {
    const mimeType =
      blob.type ||
      (finalFileName.toLowerCase().endsWith('.apk')
        ? 'application/vnd.android.package-archive'
        : finalFileName.toLowerCase().endsWith('.zip')
          ? 'application/zip'
          : 'application/octet-stream');

    const transferId = bridge.beginSave(
      finalFileName,
      mimeType,
      isSignedArtifact ? finalSubfolder : 'SigPack'
    );
    const savedPath = await streamBlobToNativeTransfer(bridge, transferId, blob);
    return { savedPath, isNative: true };
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = finalFileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { savedPath: null, isNative: false };
}

export async function downloadSignedBatchAsZip(
  items: ApkQueueItem[],
  zipFolderName: string,
  zipArchiveName: string
): Promise<{ count: number; savedPath: string | null; isNative: boolean }> {
  const signedItems = items.filter((item) => item.status === 'signed' && item.signedBlob);
  if (signedItems.length === 0) return { count: 0, savedPath: null, isNative: false };

  const zip = new JSZip();
  const cleanFolder = ensureSigPackFolderName(zipFolderName);
  const root = zip.folder(cleanFolder) ?? zip;

  const usedNames = new Map<string, number>();
  for (const item of signedItems) {
    let targetName = ensureSigPackFileName(
      item.outputFileName || `${item.fileName.replace(/\.apk$/i, '')}-SigPack-signed.apk`,
      '.apk'
    );
    const count = usedNames.get(targetName) ?? 0;
    usedNames.set(targetName, count + 1);
    if (count > 0) {
      targetName = targetName.replace(/\.apk$/i, `-${count}.apk`);
    }
    root.file(targetName, item.signedBlob!);
  }

  const outBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE', // APKs are already compressed; STORE is instant!
    comment: APP_BRAND_SIGNATURE,
  });
  const finalZipName = ensureSigPackFileName(
    zipArchiveName || 'SigPack-hasil-signing-apk.zip',
    '.zip'
  );
  const saveRes = await triggerBlobDownload(outBlob, finalZipName, cleanFolder);
  return {
    count: signedItems.length,
    savedPath: saveRes.savedPath,
    isNative: saveRes.isNative,
  };
}
