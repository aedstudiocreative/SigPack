import React from 'react';
import {
  AlertCircle,
  Archive,
  Download,
  FolderOpen,
  Info,
} from 'lucide-react';
import { DirHandleLike, OutputMode, SigningOptions } from '../types';
import { ensureSigPackFileName, ensureSigPackFolderName, resolveOutputFilename } from '../lib/format';
import { isDirectoryPickerSupported, isNativeFolderPickerSupported, isRunningInIframe } from '../lib/storage';

interface OutputSettingsViewProps {
  options: SigningOptions;
  outputDirHandle: DirHandleLike | null;
  folderPickerError: string | null;
  onUpdateOptions: (patch: Partial<SigningOptions>) => void;
  onPickOutputFolder: () => void;
  onClearOutputFolder: () => void;
}

const FILENAME_PRESETS = [
  { label: 'Default (-SigPack-signed)', pattern: '{name}-SigPack-signed.apk' },
  { label: 'Rilis (-SigPack-release)', pattern: '{name}-SigPack-release.apk' },
  { label: 'Dengan tanggal', pattern: '{name}-SigPack-{date}.apk' },
  { label: 'Nama asli + SigPack', pattern: '{name}-SigPack.apk' },
];

export const OutputSettingsView: React.FC<OutputSettingsViewProps> = ({
  options,
  outputDirHandle,
  folderPickerError,
  onUpdateOptions,
  onPickOutputFolder,
  onClearOutputFolder,
}) => {
  const previewName = resolveOutputFilename('aplikasi-toko.apk', options.filenamePattern);
  const previewFolder = ensureSigPackFolderName(options.zipFolderName);
  const previewZip = ensureSigPackFileName(options.zipArchiveName || 'SigPack-hasil-signing-apk.zip', '.zip');
  const inIframe = isRunningInIframe();
  const fsSupported = isDirectoryPickerSupported();
  const isNativeSaf = isNativeFolderPickerSupported();

  const appendToken = (token: string) => {
    const base = options.filenamePattern.replace(/\.apk$/i, '');
    onUpdateOptions({ filenamePattern: `${base}${token}.apk` });
  };

  const modes: Array<{
    id: OutputMode;
    title: string;
    description: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'folder',
      title: 'Simpan langsung ke folder lokal',
      description:
        'Tulis setiap APK hasil penandatanganan langsung ke folder pilihan di komputer Anda begitu selesai diproses.',
      icon: FolderOpen,
    },
    {
      id: 'zip',
      title: 'Kemas semua hasil ke satu file ZIP',
      description:
        'Gabungkan seluruh APK yang telah ditandatangani di dalam satu folder terstruktur dalam arsip .zip agar mudah dipindahkan.',
      icon: Archive,
    },
    {
      id: 'individual',
      title: 'Unduh otomatis satu per satu',
      description:
        'Unduh setiap APK langsung ke folder Unduhan browser segera setelah proses penandatanganan selesai.',
      icon: Download,
    },
  ];

  const sigPreview = (options.signatureBaseName || 'AED')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .toUpperCase()
    .slice(0, 8) || 'AED';

  return (
    <div className="max-w-4xl space-y-6">
      {/* Output Destination */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Tujuan Penyimpanan Output
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Tentukan bagaimana hasil penandatanganan batch disimpan ke perangkat Anda.
          </p>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {modes.map((m) => {
            const Icon = m.icon;
            const active = options.outputMode === m.id;
            return (
              <label
                key={m.id}
                className={`px-5 py-4 flex items-start gap-3.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-teal-50/40 dark:bg-teal-950/25'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <input
                  type="radio"
                  name="outputMode"
                  checked={active}
                  onChange={() => onUpdateOptions({ outputMode: m.id })}
                  className="mt-1 accent-teal-700"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-teal-700 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    />
                    <span>{m.title}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {m.description}
                  </p>
                </div>
              </label>
            );
          })}
        </div>

        {options.outputMode === 'folder' && (
          <div className="px-5 py-4 bg-slate-50 dark:bg-slate-950/50 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs">
                <p className="font-medium text-slate-700 dark:text-slate-300">Folder Tujuan Aktif</p>
                <p className="mt-0.5 font-mono text-slate-600 dark:text-slate-400">
                  {outputDirHandle ? outputDirHandle.name : 'Belum dipilih'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {outputDirHandle && (
                  <button
                    type="button"
                    onClick={onClearOutputFolder}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
                  >
                    Lepas Folder
                  </button>
                )}
                <button
                  type="button"
                  onClick={onPickOutputFolder}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  {outputDirHandle ? 'Ganti Folder' : 'Pilih Folder Tujuan'}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="folder-sub" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subfolder Output (otomatis memuat tulisan SigPack)
              </label>
              <input
                id="folder-sub"
                type="text"
                value={options.zipFolderName}
                onChange={(e) => onUpdateOptions({ zipFolderName: e.target.value })}
                placeholder="SigPack-apk-ditandatangani"
                className="w-full sm:w-80 px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
              />
              {options.zipFolderName.trim() && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Nama folder akhir: <span className="font-mono text-teal-800 dark:text-teal-300">{previewFolder}</span>
                </p>
              )}
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={options.overwriteExisting}
                onChange={(e) => onUpdateOptions({ overwriteExisting: e.target.checked })}
                className="accent-teal-700 rounded"
              />
              <span>Timpa file jika nama file sudah ada di folder tujuan</span>
            </label>

            {(folderPickerError || (!fsSupported && !isNativeSaf) || inIframe) && (
              <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-md px-3.5 py-2.5">
                <Info className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400 mt-0.5" />
                <span className="leading-relaxed">
                  {folderPickerError ||
                    (!fsSupported
                      ? 'Browser ini belum mendukung File System Access API. Gunakan mode Arsip ZIP untuk hasil batch.'
                      : 'Jika pratinjau berjalan dalam iframe, browser membatasi pemilihan folder langsung. Buka aplikasi di tab baru untuk menyimpan langsung ke folder komputer, atau gunakan mode Arsip ZIP.')}
                </span>
              </div>
            )}
          </div>
        )}

        {options.outputMode === 'zip' && (
          <div className="px-5 py-4 bg-slate-50 dark:bg-slate-950/50 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="zip-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Nama File Arsip ZIP
              </label>
              <input
                id="zip-name"
                type="text"
                value={options.zipArchiveName}
                onChange={(e) => onUpdateOptions({ zipArchiveName: e.target.value })}
                placeholder="SigPack-hasil-signing-apk.zip"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                File akhir: <span className="font-mono text-teal-800 dark:text-teal-300">{previewZip}</span>
              </p>
            </div>
            <div>
              <label htmlFor="zip-folder" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Nama Folder di Dalam ZIP
              </label>
              <input
                id="zip-folder"
                type="text"
                value={options.zipFolderName}
                onChange={(e) => onUpdateOptions({ zipFolderName: e.target.value })}
                placeholder="SigPack-apk-ditandatangani"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Folder akhir: <span className="font-mono text-teal-800 dark:text-teal-300">{previewFolder}/</span>
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Naming pattern & signature entry name */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
        <div className="space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pola Penamaan File Output
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Atur format nama file untuk seluruh APK hasil batch.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {FILENAME_PRESETS.map((preset) => {
              const active = options.filenamePattern === preset.pattern;
              return (
                <button
                  key={preset.pattern}
                  type="button"
                  onClick={() => onUpdateOptions({ filenamePattern: preset.pattern })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                    active
                      ? 'bg-teal-50 dark:bg-teal-950/50 border-teal-600 text-teal-800 dark:text-teal-300'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-2">
            <input
              type="text"
              value={options.filenamePattern}
              onChange={(e) => onUpdateOptions({ filenamePattern: e.target.value })}
              className="w-full sm:max-w-md px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Sisipkan variabel:</span>
              {['{name}', '{date}', '{time}'].map((tok) => (
                <button
                  key={tok}
                  type="button"
                  onClick={() => appendToken(`-${tok}`)}
                  className="px-2 py-0.5 font-mono text-[11px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
                >
                  {tok}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
              Pratinjau: <span className="font-mono text-slate-900 dark:text-slate-100">aplikasi-toko.apk</span> →{' '}
              <span className="font-mono font-medium text-teal-800 dark:text-teal-300">{previewName}</span>
              <span className="ml-1.5 text-slate-400 dark:text-slate-500">(label SigPack ditambahkan otomatis)</span>
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <label htmlFor="sig-base-name" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
            Nama File Tanda Tangan di META-INF
          </label>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Default menggunakan <span className="font-mono text-slate-700 dark:text-slate-300">AED</span> sehingga menghasilkan{' '}
            <span className="font-mono text-slate-700 dark:text-slate-300">META-INF/{sigPreview}.SF</span> dan{' '}
            <span className="font-mono text-slate-700 dark:text-slate-300">META-INF/{sigPreview}.RSA</span>.
          </p>
          <input
            id="sig-base-name"
            type="text"
            maxLength={8}
            value={options.signatureBaseName}
            onChange={(e) =>
              onUpdateOptions({
                signatureBaseName: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
              })
            }
            placeholder="AED"
            className="w-40 px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
          />
        </div>
      </section>

      {/* Signing Schemes & Alignment */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Skema Tanda Tangan &amp; Optimasi
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Rekomendasi: aktifkan v1, v2, v3, dan zipalign 4-byte untuk kompatibilitas penuh dari Android 5 hingga Android 15+.
          </p>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          <label className="px-5 py-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Skema v1 (JAR Signature)
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Membuat META-INF/MANIFEST.MF, {sigPreview}.SF, dan {sigPreview}.RSA (PKCS#7 SHA256withRSA). Dibutuhkan untuk Android 5–6.
              </p>
            </div>
            <input
              type="checkbox"
              checked={options.enableV1}
              onChange={(e) => onUpdateOptions({ enableV1: e.target.checked })}
              className="mt-1 w-4 h-4 accent-teal-700 shrink-0"
            />
          </label>

          <label className="px-5 py-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Skema v2 (APK Signature Scheme v2)
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Menyisipkan blok tanda tangan biner APK Sig Block 42 (RSASSA-PKCS1-v1_5 SHA-256). Wajib untuk Android 11+ (targetSdk 30+).
              </p>
            </div>
            <input
              type="checkbox"
              checked={options.enableV2}
              onChange={(e) => onUpdateOptions({ enableV2: e.target.checked })}
              className="mt-1 w-4 h-4 accent-teal-700 shrink-0"
            />
          </label>

          <label className="px-5 py-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Skema v3 (APK Signature Scheme v3)
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Menyisipkan blok biner v3 (0xf05368c0) untuk Android 9+ (API 28+) beserta proteksi anti-stripping pada v1 dan v2.
              </p>
            </div>
            <input
              type="checkbox"
              checked={options.enableV3}
              onChange={(e) => onUpdateOptions({ enableV3: e.target.checked })}
              className="mt-1 w-4 h-4 accent-teal-700 shrink-0"
            />
          </label>

          <label className="px-5 py-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Zipalign 4-byte
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Menyelaraskan offset file tak terkompresi (mis. resources.arsc) pada kelipatan 4 byte agar aplikasi dapat dipasang dan efisien di RAM.
              </p>
            </div>
            <input
              type="checkbox"
              checked={options.enableZipAlign}
              onChange={(e) => onUpdateOptions({ enableZipAlign: e.target.checked })}
              className="mt-1 w-4 h-4 accent-teal-700 shrink-0"
            />
          </label>

          <label className="px-5 py-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Page-align 4 KB untuk library (.so)
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Menyelaraskan file native .so tanpa kompresi pada kelipatan 4096 byte untuk pemuatan langsung oleh sistem Android.
              </p>
            </div>
            <input
              type="checkbox"
              checked={options.pageAlignSo}
              disabled={!options.enableZipAlign}
              onChange={(e) => onUpdateOptions({ pageAlignSo: e.target.checked })}
              className="mt-1 w-4 h-4 accent-teal-700 shrink-0 disabled:opacity-40"
            />
          </label>

          <label className="px-5 py-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Hapus tanda tangan lama otomatis
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Membersihkan MANIFEST.MF, *.SF, *.RSA, *.DSA, *.EC, dan blok APK Signature sebelumnya sebelum menandatangani ulang.
              </p>
            </div>
            <input
              type="checkbox"
              checked={options.stripExistingSignatures}
              onChange={(e) => onUpdateOptions({ stripExistingSignatures: e.target.checked })}
              className="mt-1 w-4 h-4 accent-teal-700 shrink-0"
            />
          </label>
        </div>

        {!options.enableV1 && !options.enableV2 && !options.enableV3 && (
          <div className="px-5 py-3 bg-red-50 dark:bg-red-950/40 border-t border-red-200 dark:border-red-900/60 flex items-center gap-2 text-xs text-red-800 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Minimal satu skema tanda tangan (v1, v2, atau v3) harus diaktifkan.</span>
          </div>
        )}
      </section>

      {/* Target SDK Compatibility (AndroidManifest.xml) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            SDK Target (AndroidManifest.xml)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Opsional: naikkan nilai <span className="font-mono">android:targetSdkVersion</span> pada APK yang sedang ditandatangani tanpa mengubah <span className="font-mono">minSdkVersion</span>.
          </p>
        </div>

        <div className="p-5 space-y-4">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Naikkan SDK Target saat menandatangani
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Hanya menaikkan angka jika lebih rendah dari target pilihan (tidak pernah menurunkan versi SDK APK yang sudah lebih tinggi).
              </p>
            </div>
            <input
              type="checkbox"
              checked={options.updateTargetSdk}
              onChange={(e) => onUpdateOptions({ updateTargetSdk: e.target.checked })}
              className="mt-1 w-4 h-4 accent-teal-700 shrink-0"
            />
          </label>

          {options.updateTargetSdk && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label htmlFor="target-sdk-select" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Versi SDK Target
              </label>
              <select
                id="target-sdk-select"
                value={options.targetSdkVersion}
                onChange={(e) => onUpdateOptions({ targetSdkVersion: Number(e.target.value) })}
                className="w-full sm:w-80 px-3 py-2 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
              >
                <option value={36}>API 36 — Android 16 (Terbaru Stabil, Disarankan)</option>
                <option value={35}>API 35 — Android 15</option>
                <option value={34}>API 34 — Android 14</option>
                <option value={33}>API 33 — Android 13</option>
              </select>
            </div>
          )}

          <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-md px-3.5 py-2.5">
            <Info className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400 mt-0.5" />
            <p className="leading-relaxed">
              Android 14–17 hanya memblokir instalasi APK dengan target SDK di bawah <strong>API 24 (Android 7.0)</strong>, jadi APK dengan target <strong>Android 12 (API 31)</strong> sebenarnya tetap bisa dipasang. Mengubah angka <span className="font-mono">targetSdkVersion</span> pada aplikasi/game lama tanpa recompile dapat memicu aturan runtime baru Android 13–16 (notifikasi, receiver, edge-to-edge) — selalu uji aplikasi setelah dipasang.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
