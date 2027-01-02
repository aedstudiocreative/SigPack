import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  FileText,
  FolderCog,
  Info,
  KeyRound,
  Languages,
  Layers,
  Lock,
  Menu,
  Moon,
  ScanSearch,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import {
  ApkQueueItem,
  DirHandleLike,
  InfoModalType,
  LanguageMode,
  SigningHistoryEntry,
  SigningOptions,
  ThemeMode,
  WorkspaceTab,
} from './types';
import { loadLanguageMode, saveLanguageMode, tr } from './lib/i18n';
import {
  ActiveSigningMaterial,
  DEFAULT_AED_CERT_ID,
  loadOrCreateDefaultAedCertificate,
} from './lib/certManager';
import { createSampleApkFile, signApkFile } from './lib/apkSigner';
import { quickInspectApkForQueue } from './lib/apkVerifier';
import { ensureSigPackFolderName, generateId, resolveOutputFilename } from './lib/format';
import {
  clearNativeOutputFolder,
  downloadSignedBatchAsZip,
  isNativeAndroidApp,
  isNativeFolderPickerSupported,
  loadSavedNativeOutputFolderHandle,
  loadSigningHistory,
  loadSigningOptions,
  loadThemeMode,
  pickNativeInputApkFolder,
  pickOutputDirectory,
  saveSigningHistory,
  saveSigningOptions,
  saveThemeMode,
  triggerBlobDownload,
  writeBlobToDirectory,
} from './lib/storage';
import { BatchQueueView } from './components/BatchQueueView';
import { ApkInspectorView } from './components/ApkInspectorView';
import { CertificatesView } from './components/CertificatesView';
import { OutputSettingsView } from './components/OutputSettingsView';
import { VerifyApkView } from './components/VerifyApkView';
import { InfoModal } from './components/InfoModal';
import { UpdateModal } from './components/UpdateModal';
import { ExitConfirmDialog } from './components/ExitConfirmDialog';
import {
  checkGitHubReleaseUpdate,
  formatVersionTag,
  getCurrentAppVersion,
  getEffectiveGitHubRepo,
  loadCachedUpdateResult,
  loadUpdateSettings,
  saveUpdateSettings,
  shouldAutoCheckForUpdate,
  UpdateCheckResult,
  UpdateSettings,
} from './lib/updateChecker';

interface ToastNotice {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  labelId: string;
  labelEn: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'queue', labelId: 'Antrean Batch', labelEn: 'Batch Queue', icon: Layers },
  { id: 'inspector', labelId: 'Inspektor APK', labelEn: 'APK Inspector', icon: ScanSearch },
  { id: 'certificates', labelId: 'Sertifikat Kustom', labelEn: 'Custom Certificates', icon: KeyRound },
  { id: 'output', labelId: 'Pengaturan Output', labelEn: 'Output Settings', icon: FolderCog },
  { id: 'verify', labelId: 'Verifikasi APK', labelEn: 'Verify APK', icon: ShieldCheck },
];

const EXIT_SENTINEL_KEY = '__sigpack_exit_guard';

export default function App() {
  const currentYear = new Date().getFullYear();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('queue');
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<InfoModalType | null>(null);
  const [exitDialogOpen, setExitDialogOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateSettings, setUpdateSettings] = useState<UpdateSettings>(() => loadUpdateSettings());
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(() =>
    loadCachedUpdateResult()
  );
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const updateAbortRef = useRef<AbortController | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => loadThemeMode());
  const [lang, setLang] = useState<LanguageMode>(() => loadLanguageMode());

  const [queueItems, setQueueItems] = useState<ApkQueueItem[]>([]);
  const [certificates, setCertificates] = useState<ActiveSigningMaterial[]>([]);
  const [activeCertId, setActiveCertId] = useState<string | null>(null);
  const [options, setOptions] = useState<SigningOptions>(() => loadSigningOptions());
  const [history, setHistory] = useState<SigningHistoryEntry[]>(() => loadSigningHistory());

  const [outputDirHandle, setOutputDirHandle] = useState<DirHandleLike | null>(() =>
    loadSavedNativeOutputFolderHandle()
  );
  const [folderPickerError, setFolderPickerError] = useState<string | null>(null);

  const [isProcessingBatch, setIsProcessingBatch] = useState(false);
  const stopRequestedRef = useRef(false);
  const allowExitRef = useRef(false);

  const [pendingVerifyFile, setPendingVerifyFile] = useState<File | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Refs for popstate handler so listener never needs to re-bind unnecessarily
  const menuOpenRef = useRef(menuOpen);
  const infoModalRef = useRef(infoModal);
  const updateModalOpenRef = useRef(updateModalOpen);
  const exitDialogOpenRef = useRef(exitDialogOpen);
  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);
  useEffect(() => {
    infoModalRef.current = infoModal;
  }, [infoModal]);
  useEffect(() => {
    updateModalOpenRef.current = updateModalOpen;
  }, [updateModalOpen]);
  useEffect(() => {
    exitDialogOpenRef.current = exitDialogOpen;
  }, [exitDialogOpen]);

  const activeCertMaterial =
    certificates.find((c) => c.metadata.id === activeCertId) ?? null;

  const showToast = useCallback((tone: ToastNotice['tone'], message: string) => {
    setToast({ id: generateId(), tone, message });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  // Sync light / dark theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveThemeMode(theme);
  }, [theme]);

  // Persist options & history
  useEffect(() => {
    saveSigningOptions(options);
  }, [options]);

  useEffect(() => {
    saveSigningHistory(history);
  }, [history]);

  useEffect(() => {
    saveUpdateSettings(updateSettings);
  }, [updateSettings]);

  const currentAppVersion = getCurrentAppVersion();
  const effectiveGitHubRepo = getEffectiveGitHubRepo(updateSettings);

  const handleSaveUpdateSettings = useCallback((patch: Partial<UpdateSettings>) => {
    setUpdateSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleCheckForUpdate = useCallback(
    async (repoOverride?: string, silent = false) => {
      const targetRepo = (repoOverride ?? getEffectiveGitHubRepo(updateSettings)).trim();
      updateAbortRef.current?.abort();
      const controller = new AbortController();
      updateAbortRef.current = controller;

      setIsCheckingUpdate(true);
      try {
        const res = await checkGitHubReleaseUpdate(targetRepo, lang, controller.signal);
        if (controller.signal.aborted) return;
        setUpdateResult(res);
        setUpdateSettings((prev) => ({ ...prev, lastCheckedAt: res.checkedAt }));

        if (!silent) {
          if (res.status === 'update_available') {
            showToast(
              'info',
              tr(
                lang,
                `Pembaruan tersedia: ${formatVersionTag(res.latestVersion)}.`,
                `Update available: ${formatVersionTag(res.latestVersion)}.`
              )
            );
          } else if (res.status === 'up_to_date') {
            showToast(
              'success',
              tr(
                lang,
                `SigPack ${formatVersionTag(res.currentVersion)} sudah versi terbaru.`,
                `SigPack ${formatVersionTag(res.currentVersion)} is up to date.`
              )
            );
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      } finally {
        if (updateAbortRef.current === controller) {
          setIsCheckingUpdate(false);
        }
      }
    },
    [lang, showToast, updateSettings]
  );

  const handleDismissUpdateVersion = useCallback(
    (tag: string) => {
      setUpdateSettings((prev) => ({ ...prev, dismissedTag: tag }));
      setUpdateModalOpen(false);
      showToast(
        'info',
        tr(
          lang,
          `Pemberitahuan versi ${formatVersionTag(tag)} dilewati.`,
          `Notification for ${formatVersionTag(tag)} skipped.`
        )
      );
    },
    [lang, showToast]
  );

  // Automatic silent check against GitHub Releases on startup (respects 30-min interval)
  const autoCheckTriggeredRef = useRef(false);
  useEffect(() => {
    if (autoCheckTriggeredRef.current) return;
    autoCheckTriggeredRef.current = true;
    const initialSettings = loadUpdateSettings();
    if (!shouldAutoCheckForUpdate(initialSettings)) return;
    const timer = window.setTimeout(() => {
      void handleCheckForUpdate(getEffectiveGitHubRepo(initialSettings), true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [handleCheckForUpdate]);

  useEffect(() => {
    return () => {
      updateAbortRef.current?.abort();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Initialize default AED.RSA certificate (CN=AED STUDIO CREATIVE, OU=MALANGBONG, O=GARUT, C=ID)
  useEffect(() => {
    let cancelled = false;
    loadOrCreateDefaultAedCertificate()
      .then((defaultMat) => {
        if (cancelled) return;
        setCertificates((prev) => {
          const withoutDup = prev.filter((c) => c.metadata.id !== DEFAULT_AED_CERT_ID);
          return [defaultMat, ...withoutDup];
        });
        setActiveCertId((prev) => prev ?? defaultMat.metadata.id);
      })
      .catch((err) => {
        if (!cancelled) {
          showToast(
            'error',
            err instanceof Error
              ? err.message
              : 'Gagal memuat sertifikat default AED.RSA.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  // Expose overlay closer for native Android Back button, and only register web popstate guard on browsers
  useEffect(() => {
    const win = window as unknown as {
      __sigpackCloseOverlay?: () => boolean;
    };

    win.__sigpackCloseOverlay = () => {
      if (updateModalOpenRef.current) {
        setUpdateModalOpen(false);
        return true;
      }
      if (infoModalRef.current) {
        setInfoModal(null);
        return true;
      }
      if (menuOpenRef.current) {
        setMenuOpen(false);
        return true;
      }
      if (exitDialogOpenRef.current) {
        setExitDialogOpen(false);
        return true;
      }
      return false;
    };

    // Inside native Android APK, MainActivity OnBackPressedDispatcher owns the exit AlertDialog
    // to prevent double confirmation dialogs.
    if (isNativeAndroidApp()) {
      return () => {
        delete win.__sigpackCloseOverlay;
      };
    }

    const pushGuard = () => {
      try {
        window.history.pushState({ [EXIT_SENTINEL_KEY]: true }, '', window.location.href);
      } catch {
        // ignore sandbox restrictions
      }
    };

    if (!window.history.state?.[EXIT_SENTINEL_KEY]) {
      pushGuard();
    }

    const handlePopState = () => {
      if (allowExitRef.current || isNativeAndroidApp()) return;

      if (win.__sigpackCloseOverlay?.()) {
        pushGuard();
        return;
      }

      setExitDialogOpen(true);
      pushGuard();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      delete win.__sigpackCloseOverlay;
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const handleConfirmExit = useCallback(() => {
    setExitDialogOpen(false);
    allowExitRef.current = true;

    // Support Capacitor Android WebView native exit if running inside the APK
    const win = window as unknown as {
      Capacitor?: { Plugins?: { App?: { exitApp?: () => void } } };
    };
    if (win.Capacitor?.Plugins?.App?.exitApp) {
      win.Capacitor.Plugins.App.exitApp();
      return;
    }

    // Web fallback: attempt closing tab or navigate back
    try {
      window.close();
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (!document.hidden) {
        showToast('info', 'Tutup tab browser ini untuk keluar dari aplikasi.');
        allowExitRef.current = false;
      }
    }, 300);
  }, [showToast]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleUpdateOptions = useCallback((patch: Partial<SigningOptions>) => {
    setOptions((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleRegenerateDefaultCert = useCallback(async () => {
    const fresh = await loadOrCreateDefaultAedCertificate(true);
    setCertificates((prev) => {
      const rest = prev.filter((c) => c.metadata.id !== DEFAULT_AED_CERT_ID);
      return [fresh, ...rest];
    });
    setActiveCertId(fresh.metadata.id);
    showToast('success', 'Sertifikat default AED.RSA berhasil dibuat ulang.');
  }, [showToast]);

  const handleAddFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      const apkFiles = incoming.filter((f) => f.name.toLowerCase().endsWith('.apk'));
      const skipped = incoming.length - apkFiles.length;

      if (apkFiles.length === 0) {
        showToast('error', 'Tidak ditemukan file berekstensi .apk pada pilihan Anda.');
        return;
      }

      const newItems: ApkQueueItem[] = apkFiles.map((file) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
        return {
          id: generateId(),
          file,
          fileName: file.name,
          relativePath: rel || undefined,
          fileSize: file.size,
          addedAt: Date.now(),
          status: 'pending',
          progress: 0,
          existingSigStatus: 'unknown',
        };
      });

      setQueueItems((prev) => [...prev, ...newItems]);
      showToast(
        'success',
        skipped > 0
          ? `${apkFiles.length} file APK ditambahkan (${skipped} file non-APK dilewati).`
          : `${apkFiles.length} file APK ditambahkan ke antrean.`
      );

      for (const item of newItems) {
        const info = await quickInspectApkForQueue(item.file);
        setQueueItems((prev) =>
          prev.map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  existingSigStatus: info.existingSigStatus,
                  entryCount: info.entryCount,
                  hasManifest: info.hasManifest,
                  dexCount: info.dexCount,
                }
              : row
          )
        );
      }
    },
    [showToast]
  );

  const handleCreateSampleApk = useCallback(() => {
    const sampleNumber =
      queueItems.filter((i) => i.fileName.startsWith('contoh-aplikasi')).length + 1;
    const name =
      sampleNumber === 1
        ? 'contoh-aplikasi-release.apk'
        : `contoh-aplikasi-${sampleNumber}.apk`;
    const sampleFile = createSampleApkFile(name);
    handleAddFiles([sampleFile]);
  }, [queueItems, handleAddFiles]);

  const handlePickOutputFolder = useCallback(async () => {
    setFolderPickerError(null);
    const res = await pickOutputDirectory();
    if (res.handle) {
      setOutputDirHandle(res.handle);
      setOptions((prev) => ({ ...prev, outputMode: 'folder' }));
      showToast('success', `Folder tujuan dipilih: ${res.handle.name}`);
    } else if (res.error) {
      setFolderPickerError(res.error);
      if (res.restricted) {
        showToast('info', 'Akses folder langsung dibatasi di pratinjau; mode Arsip ZIP tersedia.');
      }
    }
  }, [showToast]);

  const handlePickInputApkFolder = useCallback(async () => {
    if (!isNativeFolderPickerSupported()) return;
    const res = await pickNativeInputApkFolder();
    if (res.cancelled) return;
    if (res.files.length > 0) {
      await handleAddFiles(res.files);
    } else if (res.error) {
      showToast('error', res.error);
    } else {
      showToast(
        'info',
        res.folderName
          ? `Tidak ditemukan file .apk di dalam folder "${res.folderName}".`
          : 'Tidak ditemukan file .apk di folder yang dipilih.'
      );
    }
  }, [handleAddFiles, showToast]);

  const handleClearOutputFolder = useCallback(() => {
    clearNativeOutputFolder();
    setOutputDirHandle(null);
    setFolderPickerError(null);
  }, []);

  const handleAddAndActivateCert = useCallback(
    (material: ActiveSigningMaterial) => {
      setCertificates((prev) => [material, ...prev]);
      setActiveCertId(material.metadata.id);
      if (material.metadata.alias) {
        setOptions((prev) => ({
          ...prev,
          signatureBaseName: material.metadata.alias!
            .replace(/[^A-Za-z0-9_-]/g, '')
            .toUpperCase()
            .slice(0, 8) || 'AED',
        }));
      }
      showToast('success', `Sertifikat "${material.metadata.label}" siap digunakan.`);
    },
    [showToast]
  );

  const handleRemoveCert = useCallback(
    (id: string) => {
      if (id === DEFAULT_AED_CERT_ID) return;
      setCertificates((prev) => {
        const next = prev.filter((c) => c.metadata.id !== id);
        if (activeCertId === id) {
          setActiveCertId(next[0]?.metadata.id ?? null);
        }
        return next;
      });
    },
    [activeCertId]
  );

  const handleRemoveItem = useCallback((id: string) => {
    setQueueItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleClearItems = useCallback((onlyCompleted: boolean) => {
    setQueueItems((prev) =>
      onlyCompleted ? prev.filter((item) => item.status !== 'signed') : []
    );
  }, []);

  const handleDownloadItem = useCallback(
    async (item: ApkQueueItem) => {
      if (!item.signedBlob) return;
      const targetName =
        item.outputFileName || resolveOutputFilename(item.fileName, options.filenamePattern);
      try {
        const res = await triggerBlobDownload(
          item.signedBlob,
          targetName,
          options.zipFolderName || 'SigPack'
        );
        if (res.isNative && res.savedPath) {
          showToast('success', `Tersimpan di ${res.savedPath}`);
        }
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Gagal mengunduh file APK.');
      }
    },
    [options.filenamePattern, options.zipFolderName, showToast]
  );

  const handleDownloadAllZip = useCallback(async () => {
    try {
      const res = await downloadSignedBatchAsZip(
        queueItems,
        options.zipFolderName,
        options.zipArchiveName
      );
      if (res.count > 0) {
        showToast(
          'success',
          res.isNative && res.savedPath
            ? `${res.count} APK tersimpan di ${res.savedPath}`
            : `${res.count} APK berhasil dikemas dan diunduh sebagai ZIP.`
        );
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Gagal membuat file ZIP.');
    }
  }, [queueItems, options.zipFolderName, options.zipArchiveName, showToast]);

  const handleSaveAllToFolder = useCallback(async () => {
    if (!outputDirHandle) {
      await handlePickOutputFolder();
      return;
    }
    const signedItems = queueItems.filter((i) => i.status === 'signed' && i.signedBlob);
    if (signedItems.length === 0) return;

    let savedCount = 0;
    for (const item of signedItems) {
      try {
        const outName =
          item.outputFileName || resolveOutputFilename(item.fileName, options.filenamePattern);
        const savedPath = await writeBlobToDirectory(
          outputDirHandle,
          options.zipFolderName || null,
          outName,
          item.signedBlob!,
          options.overwriteExisting
        );
        savedCount++;
        setQueueItems((prev) =>
          prev.map((row) =>
            row.id === item.id ? { ...row, savedToFolder: true, savedPath } : row
          )
        );
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Gagal menyimpan file ke folder.');
        return;
      }
    }
    showToast('success', `${savedCount} APK berhasil disimpan ke folder "${outputDirHandle.name}".`);
  }, [
    outputDirHandle,
    queueItems,
    options.filenamePattern,
    options.zipFolderName,
    options.overwriteExisting,
    handlePickOutputFolder,
    showToast,
  ]);

  const handleInspectItem = useCallback(
    (item: ApkQueueItem) => {
      if (item.status === 'signed' && item.signedBlob) {
        const outName =
          item.outputFileName || resolveOutputFilename(item.fileName, options.filenamePattern);
        const signedFile = new File([item.signedBlob], outName, {
          type: 'application/vnd.android.package-archive',
        });
        setPendingVerifyFile(signedFile);
      } else {
        setPendingVerifyFile(item.file);
      }
      setActiveTab('verify');
    },
    [options.filenamePattern]
  );

  const handleStartBatch = useCallback(async () => {
    if (!activeCertMaterial) {
      showToast('error', 'Sertifikat default sedang disiapkan, coba sebentar lagi.');
      return;
    }
    if (!options.enableV1 && !options.enableV2 && !options.enableV3) {
      setActiveTab('output');
      showToast('error', 'Aktifkan minimal satu skema tanda tangan (v1, v2, atau v3).');
      return;
    }

    const targets = queueItems.filter(
      (item) => item.status === 'pending' || item.status === 'error'
    );
    if (targets.length === 0) return;

    let activeDir = outputDirHandle;
    if (options.outputMode === 'folder' && !activeDir) {
      const picked = await pickOutputDirectory();
      if (picked.handle) {
        activeDir = picked.handle;
        setOutputDirHandle(picked.handle);
        setFolderPickerError(null);
      } else if (picked.error) {
        setFolderPickerError(picked.error);
      }
    }

    stopRequestedRef.current = false;
    setIsProcessingBatch(true);

    let successCount = 0;
    let failCount = 0;
    const newlySignedItems: ApkQueueItem[] = [];

    for (const target of targets) {
      if (stopRequestedRef.current) break;

      const outName = resolveOutputFilename(target.fileName, options.filenamePattern);
      setQueueItems((prev) =>
        prev.map((row) =>
          row.id === target.id
            ? {
                ...row,
                status: 'processing',
                progress: 2,
                stageLabel: 'Memulai…',
                errorMessage: undefined,
                outputFileName: outName,
              }
            : row
        )
      );

      try {
        const result = await signApkFile(target.file, activeCertMaterial, {
          enableV1: options.enableV1,
          enableV2: options.enableV2,
          enableV3: options.enableV3,
          enableZipAlign: options.enableZipAlign,
          pageAlignSo: options.pageAlignSo,
          stripExistingSignatures: options.stripExistingSignatures,
          updateTargetSdk: options.updateTargetSdk,
          targetSdkVersion: options.targetSdkVersion,
          signatureBaseName: options.signatureBaseName || activeCertMaterial.metadata.alias || 'AED',
          onProgress: (progress, stageLabel) => {
            setQueueItems((prev) =>
              prev.map((row) =>
                row.id === target.id ? { ...row, progress, stageLabel } : row
              )
            );
          },
        });

        let savedToFolder = false;
        let savedPath: string | undefined;
        let destinationLabel = 'Memori Browser (siap diunduh)';

        const taggedFolder = ensureSigPackFolderName(options.zipFolderName || 'SigPack');
        if (options.outputMode === 'folder' && activeDir) {
          try {
            savedPath = await writeBlobToDirectory(
              activeDir,
              options.zipFolderName ? taggedFolder : null,
              outName,
              result.signedBlob,
              options.overwriteExisting
            );
            savedToFolder = true;
            destinationLabel = savedPath;
          } catch (writeErr) {
            setFolderPickerError(
              writeErr instanceof Error
                ? writeErr.message
                : 'Gagal menulis langsung ke folder tujuan.'
            );
          }
        } else if (options.outputMode === 'individual') {
          try {
            const dlRes = await triggerBlobDownload(
              result.signedBlob,
              outName,
              taggedFolder
            );
            if (dlRes.isNative && dlRes.savedPath) {
              savedToFolder = true;
              savedPath = dlRes.savedPath;
              destinationLabel = dlRes.savedPath;
            } else {
              destinationLabel = 'Unduhan Browser';
            }
          } catch (dlErr) {
            showToast(
              'error',
              dlErr instanceof Error ? dlErr.message : 'Gagal menyimpan file ke Download.'
            );
          }
        } else if (options.outputMode === 'zip') {
          destinationLabel = `ZIP / ${taggedFolder}`;
        }

        const updatedItem: ApkQueueItem = {
          ...target,
          status: 'signed',
          progress: 100,
          stageLabel: 'Selesai',
          outputFileName: outName,
          outputSize: result.outputSize,
          signedBlob: result.signedBlob,
          savedToFolder,
          savedPath,
          signedWithCertLabel: activeCertMaterial.metadata.label,
          signedSchemes: result.schemes,
          alignedAfterSign: options.enableZipAlign,
          durationMs: result.durationMs,
          entryCount: result.entryCount,
          hasManifest: result.hasManifest,
          dexCount: result.dexCount,
        };

        newlySignedItems.push(updatedItem);
        successCount++;

        setQueueItems((prev) =>
          prev.map((row) => (row.id === target.id ? updatedItem : row))
        );

        const historyEntry: SigningHistoryEntry = {
          id: generateId(),
          fileName: target.fileName,
          outputFileName: outName,
          certLabel: activeCertMaterial.metadata.label,
          certFingerprint: activeCertMaterial.metadata.sha256Fingerprint,
          schemes: result.schemes,
          outputMode: options.outputMode,
          destinationLabel,
          outputSize: result.outputSize,
          durationMs: result.durationMs,
          signedAt: Date.now(),
        };
        setHistory((prev) => [historyEntry, ...prev].slice(0, 50));
      } catch (err) {
        failCount++;
        const msg = err instanceof Error ? err.message : 'Gagal menandatangani APK.';
        setQueueItems((prev) =>
          prev.map((row) =>
            row.id === target.id
              ? {
                  ...row,
                  status: 'error',
                  progress: 0,
                  stageLabel: undefined,
                  errorMessage: msg,
                }
              : row
          )
        );
      }
    }

    setIsProcessingBatch(false);

    let zipSavedPath: string | null = null;
    if (options.outputMode === 'zip' && newlySignedItems.length > 0 && !stopRequestedRef.current) {
      try {
        const zipRes = await downloadSignedBatchAsZip(
          newlySignedItems,
          options.zipFolderName,
          options.zipArchiveName
        );
        zipSavedPath = zipRes.savedPath;
      } catch (zipErr) {
        showToast(
          'error',
          zipErr instanceof Error ? zipErr.message : 'Gagal menyimpan arsip ZIP.'
        );
      }
    }

    if (stopRequestedRef.current) {
      showToast('info', `Proses dihentikan (${successCount} selesai).`);
    } else if (failCount > 0) {
      showToast(
        'info',
        `Selesai dengan catatan: ${successCount} berhasil, ${failCount} gagal.`
      );
    } else if (successCount > 0) {
      const destMsg =
        options.outputMode === 'folder' && activeDir
          ? ` dan disimpan ke folder "${activeDir.name}"`
          : options.outputMode === 'zip'
            ? zipSavedPath
              ? ` dan tersimpan di ${zipSavedPath}`
              : ' dan diunduh sebagai arsip ZIP'
            : isNativeAndroidApp()
              ? ` ke folder Download/${ensureSigPackFolderName(options.zipFolderName || 'SigPack')}`
              : '';
      showToast('success', `${successCount} APK berhasil ditandatangani${destMsg}.`);
    }
  }, [activeCertMaterial, options, queueItems, outputDirHandle, showToast]);

  const handleStopBatch = useCallback(() => {
    stopRequestedRef.current = true;
  }, []);

  const handleToggleLanguage = useCallback(() => {
    setLang((prev) => {
      const next: LanguageMode = prev === 'id' ? 'en' : 'id';
      saveLanguageMode(next);
      return next;
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const activeNavItem = NAV_ITEMS.find((item) => item.id === activeTab);
  const currentNavLabel = activeNavItem
    ? tr(lang, activeNavItem.labelId, activeNavItem.labelEn)
    : tr(lang, 'Antrean Batch', 'Batch Queue');

  const hasAvailableUpdate = Boolean(
    updateResult?.status === 'update_available' &&
      updateResult.latestVersion &&
      updateResult.latestVersion !== updateSettings.dismissedTag
  );

  return (
    <div className="min-h-screen flex bg-[#F6F7F9] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Hamburger 3-line Menu Slide-over Drawer (available on mobile & desktop) */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menu aplikasi"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 dark:bg-black/65 backdrop-blur-[1px]"
            onClick={() => setMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 h-full flex flex-col justify-between shadow-xl">
            <div className="overflow-y-auto">
              <div className="min-h-14 pt-[env(safe-area-inset-top)] px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-md bg-teal-700 text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </span>
                  <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    SigPack
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Tutup menu"
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Navigation section */}
              <div className="p-3 border-b border-slate-200 dark:border-slate-800">
                <p className="px-3 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  {tr(lang, 'Navigasi', 'Navigation')}
                </p>
                <div className="space-y-0.5">
                  {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive
                                ? 'text-teal-700 dark:text-teal-400'
                                : 'text-slate-400'
                            }`}
                          />
                          <span>{tr(lang, item.labelId, item.labelEn)}</span>
                        </span>
                        {item.id === 'queue' && queueItems.length > 0 && (
                          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {queueItems.length}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Information & Legal */}
              <div className="p-3 space-y-0.5">
                <p className="px-3 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  {tr(lang, 'Informasi', 'Information')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setUpdateModalOpen(true);
                  }}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <ArrowUpCircle
                      className={`w-4 h-4 shrink-0 ${
                        hasAvailableUpdate
                          ? 'text-teal-700 dark:text-teal-400'
                          : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{tr(lang, 'Cek Pembaruan', 'Check Updates')}</span>
                  </span>
                  {hasAvailableUpdate ? (
                    <span className="w-2 h-2 rounded-full bg-teal-600 dark:bg-teal-400 shrink-0" />
                  ) : (
                    <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                      {formatVersionTag(currentAppVersion)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setInfoModal('about');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                >
                  <Info className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{tr(lang, 'Tentang Aplikasi', 'About App')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setInfoModal('terms');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{tr(lang, 'Syarat dan Ketentuan', 'Terms & Conditions')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setInfoModal('privacy');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                >
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{tr(lang, 'Kebijakan dan Privasi', 'Privacy Policy')}</span>
                </button>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <p className="font-medium text-slate-700 dark:text-slate-300">
                @ {currentYear} | Aed Studio Creative
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex-col justify-between">
        <div>
          <div className="h-14 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              className="flex items-center gap-2.5 text-slate-900 dark:text-slate-100 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="w-7 h-7 rounded-md bg-teal-700 text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <span className="font-display text-lg font-bold tracking-tight">
                SigPack
              </span>
            </button>
          </div>

          <nav className="p-3 space-y-1" aria-label="Menu utama">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const showQueueCount = item.id === 'queue' && queueItems.length > 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-teal-700 dark:text-teal-400' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{tr(lang, item.labelId, item.labelEn)}</span>
                  </span>
                  {showQueueCount && (
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {queueItems.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
          <div className="text-slate-700 dark:text-slate-300 font-medium truncate">
            {activeCertMaterial ? activeCertMaterial.metadata.label : '(default)'}
          </div>
          <p className="text-[11px] leading-relaxed">
            @ {currentYear} | Aed Studio Creative
          </p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="min-h-14 pt-[env(safe-area-inset-top)] sticky top-0 z-20 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Buka menu 3 garis"
              title="Menu aplikasi, pembaruan, dan informasi"
              className="relative p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer transition-colors shrink-0"
            >
              <Menu className="w-5 h-5" />
              {hasAvailableUpdate && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-teal-600 dark:bg-teal-400"
                />
              )}
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">SigPack</span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate">
                {currentNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={
                theme === 'dark'
                  ? tr(lang, 'Ubah ke mode terang', 'Switch to light mode')
                  : tr(lang, 'Ubah ke mode gelap', 'Switch to dark mode')
              }
              title={
                theme === 'dark'
                  ? tr(lang, 'Mode Terang', 'Light Mode')
                  : tr(lang, 'Mode Gelap', 'Dark Mode')
              }
              className="px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <Moon className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
              )}
              <span className="hidden sm:inline">
                {theme === 'dark'
                  ? tr(lang, 'Terang', 'Light')
                  : tr(lang, 'Gelap', 'Dark')}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleLanguage}
              aria-label={tr(lang, 'Terjemahkan ke Bahasa Inggris', 'Translate to Indonesian')}
              title={tr(lang, 'Ganti bahasa (ID / EN)', 'Switch language (ID / EN)')}
              className="px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Languages className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span className="font-mono font-semibold">{lang.toUpperCase()}</span>
            </button>
          </div>
        </header>

        {/* Subtle GitHub Release update notification strip */}
        {hasAvailableUpdate && updateResult?.latestVersion && (
          <div className="bg-teal-50 dark:bg-teal-950/50 border-b border-teal-200 dark:border-teal-800/70 px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-teal-900 dark:text-teal-200">
              <ArrowUpCircle className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span className="truncate">
                {tr(
                  lang,
                  `Versi baru tersedia: ${formatVersionTag(updateResult.latestVersion)} (saat ini ${formatVersionTag(currentAppVersion)})`,
                  `New version available: ${formatVersionTag(updateResult.latestVersion)} (current ${formatVersionTag(currentAppVersion)})`
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                className="px-2.5 py-1 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                {tr(lang, 'Lihat & Unduh', 'View & Download')}
              </button>
              <button
                type="button"
                onClick={() => handleDismissUpdateVersion(updateResult.latestVersion!)}
                aria-label={tr(lang, 'Tutup pemberitahuan update', 'Dismiss update notice')}
                className="p-1 text-teal-700/70 hover:text-teal-900 dark:text-teal-300/70 dark:hover:text-teal-100 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Active Toast Feedback */}
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 max-w-sm">
            <div
              role="status"
              className={`flex items-start gap-2.5 px-4 py-3 rounded-lg border shadow-sm text-xs bg-white dark:bg-slate-900 ${
                toast.tone === 'success'
                  ? 'border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : toast.tone === 'error'
                    ? 'border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
                    : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
              }`}
            >
              {toast.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    toast.tone === 'error'
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-teal-700 dark:text-teal-400'
                  }`}
                />
              )}
              <span className="leading-relaxed flex-1">{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Tutup pemberitahuan"
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Viewport content */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {activeTab === 'queue' && (
            <BatchQueueView
              lang={lang}
              items={queueItems}
              activeCert={activeCertMaterial?.metadata ?? null}
              options={options}
              outputDirHandle={outputDirHandle}
              isProcessingBatch={isProcessingBatch}
              history={history}
              onAddFiles={handleAddFiles}
              onPickInputApkFolder={handlePickInputApkFolder}
              onCreateSampleApk={handleCreateSampleApk}
              onStartBatch={handleStartBatch}
              onStopBatch={handleStopBatch}
              onRemoveItem={handleRemoveItem}
              onClearItems={handleClearItems}
              onDownloadItem={handleDownloadItem}
              onDownloadAllZip={handleDownloadAllZip}
              onSaveAllToFolder={handleSaveAllToFolder}
              onInspectItem={handleInspectItem}
              onClearHistory={() => setHistory([])}
            />
          )}

          {activeTab === 'inspector' && (
            <ApkInspectorView
              lang={lang}
              activeCertMaterial={activeCertMaterial}
              options={options}
              onSendToVerify={(file) => {
                setPendingVerifyFile(file);
                setActiveTab('verify');
              }}
              onToast={(tone, message) => showToast(tone, message)}
            />
          )}

          {activeTab === 'certificates' && (
            <CertificatesView
              certificates={certificates}
              activeCertId={activeCertId}
              onAddAndActivateCert={handleAddAndActivateCert}
              onSelectCert={(id) => {
                setActiveCertId(id);
                const selected = certificates.find((c) => c.metadata.id === id);
                if (selected?.metadata.alias) {
                  setOptions((prev) => ({
                    ...prev,
                    signatureBaseName:
                      selected.metadata.alias!
                        .replace(/[^A-Za-z0-9_-]/g, '')
                        .toUpperCase()
                        .slice(0, 8) || 'AED',
                  }));
                }
                showToast('info', tr(lang, 'Sertifikat aktif diperbarui.', 'Active certificate updated.'));
              }}
              onRemoveCert={handleRemoveCert}
              onRegenerateDefaultCert={handleRegenerateDefaultCert}
            />
          )}

          {activeTab === 'output' && (
            <OutputSettingsView
              options={options}
              outputDirHandle={outputDirHandle}
              folderPickerError={folderPickerError}
              onUpdateOptions={handleUpdateOptions}
              onPickOutputFolder={handlePickOutputFolder}
              onClearOutputFolder={handleClearOutputFolder}
            />
          )}

          {activeTab === 'verify' && (
            <VerifyApkView
              pendingFileToInspect={pendingVerifyFile}
              onConsumedPendingFile={() => setPendingVerifyFile(null)}
            />
          )}
        </main>

        {/* Quiet copyright footer */}
        <footer className="px-4 sm:px-6 lg:px-8 py-4 border-t border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
          @ {currentYear} | Aed Studio Creative
        </footer>
      </div>

      {/* Info Modal (About / Terms / Privacy) */}
      <InfoModal lang={lang} activeModal={infoModal} onClose={() => setInfoModal(null)} />

      {/* GitHub Release Update Modal */}
      <UpdateModal
        lang={lang}
        open={updateModalOpen}
        currentVersion={currentAppVersion}
        settings={updateSettings}
        effectiveRepo={effectiveGitHubRepo}
        result={updateResult}
        isChecking={isCheckingUpdate}
        onClose={() => setUpdateModalOpen(false)}
        onCheckNow={(repoOverride) => {
          void handleCheckForUpdate(repoOverride, false);
        }}
        onSaveSettings={handleSaveUpdateSettings}
        onDismissVersion={handleDismissUpdateVersion}
      />

      {/* Exit Confirmation Dialog */}
      <ExitConfirmDialog
        lang={lang}
        open={exitDialogOpen}
        onCancel={() => setExitDialogOpen(false)}
        onConfirmExit={handleConfirmExit}
      />
    </div>
  );
}
