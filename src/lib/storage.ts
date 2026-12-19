import JSZip from 'jszip';
import {
  ApkQueueItem,
  DirHandleLike,
  SigningHistoryEntry,
  SigningOptions,
  ThemeMode,
} from '../types';

const STORAGE_OPTIONS_KEY = 'sigpack_options_v1';
const STORAGE_HISTORY_KEY = 'sigpack_history_v1';
const STORAGE_THEME_KEY = 'sigpack_theme_v1';

export const DEFAULT_SIGNING_OPTIONS: SigningOptions = {
  enableV1: true,
  enableV2: true,
  enableZipAlign: true,
  pageAlignSo: true,
  stripExistingSignatures: true,
  overwriteExisting: true,
  signatureBaseName: 'AED',
  filenamePattern: '{name}-signed.apk',
  zipFolderName: 'apk-ditandatangani',
  zipArchiveName: 'hasil-signing-apk.zip',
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
    return { ...DEFAULT_SIGNING_OPTIONS, ...parsed };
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

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as Record<string, unknown>).showDirectoryPicker === 'function';
}

export function isRunningInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function pickOutputDirectory(): Promise<{
  handle: DirHandleLike | null;
  error?: string;
  restricted?: boolean;
}> {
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
  if (typeof dirHandle.requestPermission === 'function') {
    const current = typeof dirHandle.queryPermission === 'function'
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
  const cleanSub = subfolderName?.replace(/[\\/:*?"<>|]/g, '').trim();
  if (cleanSub) {
    targetDir = await dirHandle.getDirectoryHandle(cleanSub, { create: true });
  }

  const finalName = await resolveUniqueFileName(targetDir, fileName, overwrite);
  const fileHandle = await targetDir.getFileHandle(finalName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();

  return cleanSub ? `${dirHandle.name}/${cleanSub}/${finalName}` : `${dirHandle.name}/${finalName}`;
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadSignedBatchAsZip(
  items: ApkQueueItem[],
  zipFolderName: string,
  zipArchiveName: string
): Promise<number> {
  const signedItems = items.filter((item) => item.status === 'signed' && item.signedBlob);
  if (signedItems.length === 0) return 0;

  const zip = new JSZip();
  const cleanFolder = zipFolderName.replace(/[\\:*?"<>|]/g, '').trim().replace(/^\/+|\/+$/g, '');
  const root = cleanFolder ? zip.folder(cleanFolder) ?? zip : zip;

  const usedNames = new Map<string, number>();
  for (const item of signedItems) {
    let targetName = item.outputFileName || `${item.fileName.replace(/\.apk$/i, '')}-signed.apk`;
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
  });
  const finalZipName = zipArchiveName.toLowerCase().endsWith('.zip')
    ? zipArchiveName
    : `${zipArchiveName || 'hasil-signing-apk'}.zip`;
  triggerBlobDownload(outBlob, finalZipName);
  return signedItems.length;
}
