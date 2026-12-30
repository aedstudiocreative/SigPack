import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Clock,
  Download,
  FileArchive,
  FolderInput,
  FolderOpen,
  Loader2,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ApkQueueItem,
  CertMetadata,
  DirHandleLike,
  ExistingSigStatus,
  LanguageMode,
  SigningHistoryEntry,
  SigningOptions,
} from '../types';
import {
  formatBytes,
  formatDateTimeID,
  formatDuration,
  resolveOutputFilename,
} from '../lib/format';
import { tr } from '../lib/i18n';
import { isNativeFolderPickerSupported } from '../lib/storage';

interface BatchQueueViewProps {
  lang: LanguageMode;
  items: ApkQueueItem[];
  activeCert: CertMetadata | null;
  options: SigningOptions;
  outputDirHandle: DirHandleLike | null;
  isProcessingBatch: boolean;
  history: SigningHistoryEntry[];
  onAddFiles: (files: FileList | File[]) => void;
  onCreateSampleApk: () => void;
  onStartBatch: () => void;
  onStopBatch: () => void;
  onRemoveItem: (id: string) => void;
  onClearItems: (onlyCompleted: boolean) => void;
  onDownloadItem: (item: ApkQueueItem) => void;
  onDownloadAllZip: () => void;
  onSaveAllToFolder: () => void;
  onPickInputApkFolder: () => void;
  onInspectItem: (item: ApkQueueItem) => void;
  onClearHistory: () => void;
}

type StatusFilter = 'all' | 'pending' | 'signed' | 'error';

function formatExistingStatus(status: ExistingSigStatus, lang: LanguageMode): string {
  switch (status) {
    case 'signed_v1_v2_v3':
      return tr(lang, 'Sudah v1 + v2 + v3', 'Signed v1 + v2 + v3');
    case 'signed_v2_v3':
      return tr(lang, 'Sudah v2 + v3', 'Signed v2 + v3');
    case 'signed_v1_v3':
      return tr(lang, 'Sudah v1 + v3', 'Signed v1 + v3');
    case 'signed_v1_v2':
      return tr(lang, 'Sudah v1 + v2', 'Signed v1 + v2');
    case 'signed_v3':
      return tr(lang, 'Sudah v3', 'Signed v3');
    case 'signed_v2':
      return tr(lang, 'Sudah v2', 'Signed v2');
    case 'signed_v1':
      return tr(lang, 'Sudah v1', 'Signed v1');
    case 'unsigned':
      return tr(lang, 'Belum ditandatangani', 'Unsigned');
    case 'invalid':
      return tr(lang, 'Struktur tidak valid', 'Invalid structure');
    default:
      return tr(lang, 'Memeriksa…', 'Checking…');
  }
}

export const BatchQueueView: React.FC<BatchQueueViewProps> = ({
  lang,
  items,
  activeCert,
  options,
  outputDirHandle,
  isProcessingBatch,
  history,
  onAddFiles,
  onCreateSampleApk,
  onStartBatch,
  onStopBatch,
  onRemoveItem,
  onClearItems,
  onDownloadItem,
  onDownloadAllZip,
  onSaveAllToFolder,
  onPickInputApkFolder,
  onInspectItem,
  onClearHistory,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const counts = useMemo(() => {
    let pending = 0;
    let processing = 0;
    let signed = 0;
    let error = 0;
    let totalSize = 0;
    for (const item of items) {
      totalSize += item.fileSize;
      if (item.status === 'pending') pending++;
      else if (item.status === 'processing') processing++;
      else if (item.status === 'signed') signed++;
      else if (item.status === 'error') error++;
    }
    return { total: items.length, pending, processing, signed, error, totalSize };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'pending' && item.status !== 'pending' && item.status !== 'processing') {
        return false;
      }
      if (statusFilter === 'signed' && item.status !== 'signed') return false;
      if (statusFilter === 'error' && item.status !== 'error') return false;
      if (!q) return true;
      return (
        item.fileName.toLowerCase().includes(q) ||
        (item.outputFileName ?? '').toLowerCase().includes(q) ||
        (item.relativePath ?? '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, statusFilter]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  const canStart =
    !isProcessingBatch &&
    Boolean(activeCert) &&
    items.some((i) => i.status === 'pending' || i.status === 'error') &&
    (options.enableV1 || options.enableV2 || options.enableV3);

  const schemeText =
    [
      options.enableV1 ? 'v1' : null,
      options.enableV2 ? 'v2' : null,
      options.enableV3 ? 'v3' : null,
    ]
      .filter(Boolean)
      .join(' + ') || tr(lang, 'Tidak ada', 'None');

  const sigBaseName = (options.signatureBaseName || activeCert?.alias || 'AED').toUpperCase();

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".apk,application/vnd.android.package-archive"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* App Title & Description */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-6 py-7 flex flex-col items-center text-center gap-3">
        <div className="flex items-center justify-center gap-3">
          <span className="w-10 h-10 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            SigPack
          </h2>
        </div>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
          {tr(
            lang,
            'Kemas, segel, dan siapkan banyak APK sekaligus dalam satu aliran kerja cepat. Dukungan penuh skema v1, v2, dan v3 dengan zipalign otomatis—diproses rapi, aman, dan 100% langsung di perangkat Anda.',
            'Pack, seal, and prep multiple APKs at once in one seamless flow. Full v1, v2, and v3 scheme signing with automatic zipalign—clean, secure, and 100% processed right on your device.'
          )}
        </p>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsDragging(false);
          }
        }}
        onDrop={handleDrop}
        className={`rounded-lg border border-dashed transition-colors px-6 py-8 text-center ${
          isDragging
            ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/30'
            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-600'
        }`}
      >
        <div className="mx-auto w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300">
          <Upload className="w-5 h-5" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
          {tr(lang, 'Seret dan lepas file APK atau folder sumber di sini', 'Drag and drop APK files or a source folder here')}
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          {tr(
            lang,
            'Mendukung banyak file .apk sekaligus untuk batch processing otomatis. Seluruh file diproses lokal di perangkat tanpa diunggah ke server.',
            'Supports multiple .apk files at once for automatic batch signing. All files are processed locally on your device without server uploads.'
          )}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {tr(lang, 'Pilih File APK', 'Select APK Files')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (isNativeFolderPickerSupported()) {
                onPickInputApkFolder();
              } else {
                folderInputRef.current?.click();
              }
            }}
            className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderInput className="w-3.5 h-3.5" />
            {tr(lang, 'Pilih Folder APK', 'Select APK Folder')}
          </button>
          <button
            type="button"
            onClick={onCreateSampleApk}
            className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileArchive className="w-3.5 h-3.5" />
            {tr(lang, 'Coba APK Contoh', 'Try Sample APK')}
          </button>
        </div>
      </div>

      {/* Queue table panel */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px] sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tr(lang, 'Cari nama APK...', 'Search APK name...')}
                className="w-full sm:w-56 pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-800 focus:border-teal-600 focus:outline-none transition-colors"
              />
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
              {(
                [
                  { id: 'all', label: tr(lang, 'Semua', 'All') },
                  { id: 'pending', label: tr(lang, 'Menunggu', 'Pending') },
                  { id: 'signed', label: tr(lang, 'Selesai', 'Done') },
                  { id: 'error', label: tr(lang, 'Gagal', 'Failed') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {counts.signed > 0 && (
              <>
                {outputDirHandle && (
                  <button
                    type="button"
                    onClick={onSaveAllToFolder}
                    disabled={isProcessingBatch}
                    className="px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {tr(lang, 'Simpan ke Folder', 'Save to Folder')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDownloadAllZip}
                  disabled={isProcessingBatch}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  {tr(lang, 'Unduh Semua (ZIP)', 'Download All (ZIP)')}
                </button>
              </>
            )}

            {counts.total > 0 && !isProcessingBatch && (
              <button
                type="button"
                onClick={() => onClearItems(counts.signed > 0 && counts.pending > 0)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {counts.signed > 0 && counts.pending > 0
                  ? tr(lang, 'Bersihkan Selesai', 'Clear Done')
                  : tr(lang, 'Kosongkan', 'Clear All')}
              </button>
            )}

            {isProcessingBatch ? (
              <button
                type="button"
                onClick={onStopBatch}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                {tr(lang, 'Hentikan', 'Stop')}
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartBatch}
                disabled={!canStart}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-500 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {tr(lang, 'Tandatangani Semua', 'Sign All')}
              </button>
            )}
          </div>
        </div>

        {items.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {tr(lang, 'Antrean masih kosong', 'Queue is empty')}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              {tr(
                lang,
                `Tambahkan beberapa file .apk atau satu folder berisi APK untuk mulai menandatangani secara otomatis dengan sertifikat ${sigBaseName}.RSA.`,
                `Add multiple .apk files or a folder of APKs to start signing automatically with the ${sigBaseName}.RSA certificate.`
              )}
            </p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {tr(lang, 'Tidak ada file APK yang cocok dengan filter atau pencarian.', 'No APK files match the current filter or search.')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pl-5 pr-3">{tr(lang, 'File APK', 'APK File')}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{tr(lang, 'Ukuran', 'Size')}</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">{tr(lang, 'Kondisi Awal', 'Original State')}</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">{tr(lang, 'Status', 'Status')}</th>
                  <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">{tr(lang, 'Aksi', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filteredItems.map((item) => {
                  const previewOut =
                    item.outputFileName ||
                    resolveOutputFilename(item.fileName, options.filenamePattern);

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors align-middle"
                    >
                      <td className="py-3 pl-5 pr-3 min-w-[240px]">
                        <div
                          className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-md"
                          title={item.fileName}
                        >
                          {item.fileName}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono truncate max-w-md">
                          → {previewOut}
                          {item.savedToFolder && item.savedPath && (
                            <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-sans">
                              Tersimpan di {item.savedPath}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <div>{formatBytes(item.fileSize)}</div>
                        {item.outputSize && (
                          <div className="text-slate-400 dark:text-slate-500">
                            → {formatBytes(item.outputSize)}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <div>{formatExistingStatus(item.existingSigStatus, lang)}</div>
                        {item.entryCount ? (
                          <div className="text-slate-400 dark:text-slate-500 tabular-nums">
                            {item.entryCount} {tr(lang, 'entri', 'entries')}
                            {item.dexCount ? ` · ${item.dexCount} dex` : ''}
                          </div>
                        ) : null}
                      </td>

                      <td className="py-3 px-3 min-w-[180px]">
                        {item.status === 'pending' && (
                          <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            {tr(lang, 'Menunggu', 'Pending')}
                          </span>
                        )}
                        {item.status === 'processing' && (
                          <div className="space-y-1 max-w-[200px]">
                            <div className="flex items-center justify-between gap-2 text-xs text-teal-800 dark:text-teal-300">
                              <span className="inline-flex items-center gap-1.5 truncate">
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                <span className="truncate">{item.stageLabel || tr(lang, 'Memproses…', 'Processing…')}</span>
                              </span>
                              <span className="font-mono tabular-nums shrink-0">{item.progress}%</span>
                            </div>
                            <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-teal-600 transition-all duration-150"
                                style={{ width: `${Math.max(4, item.progress)}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {item.status === 'signed' && (
                          <div>
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              {tr(lang, 'Selesai', 'Done')}
                              {item.signedSchemes?.length
                                ? ` (${item.signedSchemes.join(' + ')})`
                                : ''}
                            </span>
                            {typeof item.durationMs === 'number' && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                {formatDuration(item.durationMs)}
                                {item.alignedAfterSign ? ' · zipalign' : ''}
                              </div>
                            )}
                          </div>
                        )}
                        {item.status === 'error' && (
                          <div className="space-y-0.5 max-w-[240px]">
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              {tr(lang, 'Gagal', 'Failed')}
                            </span>
                            {item.errorMessage && (
                              <p className="text-[11px] text-red-600 dark:text-red-400 leading-snug">
                                {item.errorMessage}
                              </p>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onInspectItem(item)}
                            title={item.status === 'signed' ? 'Verifikasi hasil tanda tangan' : 'Periksa struktur APK'}
                            aria-label={`Verifikasi ${item.fileName}`}
                            className="p-2 text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded-md transition-colors cursor-pointer"
                          >
                            <ShieldCheck className="w-4 h-4" />
                          </button>
                          {item.status === 'signed' && item.signedBlob && (
                            <button
                              type="button"
                              onClick={() => onDownloadItem(item)}
                              title="Unduh file ini"
                              aria-label={`Unduh ${item.outputFileName || item.fileName}`}
                              className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveItem(item.id)}
                            disabled={item.status === 'processing'}
                            title="Hapus dari antrean"
                            aria-label={`Hapus ${item.fileName}`}
                            className="p-2 text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 rounded-md transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent signing history */}
      {history.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr(lang, 'Riwayat Penandatanganan Terakhir', 'Recent Signing History')}
            </h3>
            <button
              type="button"
              onClick={onClearHistory}
              className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              {tr(lang, 'Hapus Riwayat', 'Clear History')}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400 font-medium">
                  <th className="py-2 pl-5 pr-3">{tr(lang, 'File Output', 'Output File')}</th>
                  <th className="py-2 px-3">{tr(lang, 'Sertifikat', 'Certificate')}</th>
                  <th className="py-2 px-3 whitespace-nowrap">{tr(lang, 'Skema', 'Scheme')}</th>
                  <th className="py-2 px-3">{tr(lang, 'Tujuan', 'Destination')}</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">{tr(lang, 'Ukuran', 'Size')}</th>
                  <th className="py-2 pl-3 pr-5 text-right whitespace-nowrap">{tr(lang, 'Waktu', 'Time')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {history.slice(0, 8).map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 pl-5 pr-3 font-mono text-slate-900 dark:text-slate-100 truncate max-w-[260px]">
                      {entry.outputFileName}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                      {entry.certLabel}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {entry.schemes.join(' + ')}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                      {entry.destinationLabel}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatBytes(entry.outputSize)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTimeID(entry.signedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4-column unboxed summary strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {tr(lang, 'Total Antrean', 'Total Queue')}
          </p>
          <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {counts.total}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {formatBytes(counts.totalSize)}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {tr(lang, 'Menunggu Proses', 'Pending')}
          </p>
          <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {counts.pending + counts.processing}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {counts.processing > 0
              ? tr(lang, 'Sedang berjalan', 'In progress')
              : tr(lang, 'Siap ditandatangani', 'Ready to sign')}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {tr(lang, 'Berhasil Ditandatangani', 'Signed')}
          </p>
          <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {counts.signed}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {counts.signed > 0
              ? `${tr(lang, 'Skema', 'Scheme')} ${schemeText}`
              : tr(lang, 'Belum ada hasil', 'No output yet')}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {tr(lang, 'Gagal', 'Failed')}
          </p>
          <p className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${counts.error > 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'}`}>
            {counts.error}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {counts.error > 0
              ? tr(lang, 'Perlu diperiksa ulang', 'Needs review')
              : tr(lang, 'Tidak ada kendala', 'No issues')}
          </p>
        </div>
      </div>
    </div>
  );
};
