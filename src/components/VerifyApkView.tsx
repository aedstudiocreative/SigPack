import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { ApkInspectionSummary } from '../types';
import { inspectAndVerifyApk } from '../lib/apkVerifier';
import { formatAndroidApiLabel } from '../lib/axmlPatcher';
import { formatBytes, formatDateID } from '../lib/format';

interface VerifyApkViewProps {
  pendingFileToInspect: File | null;
  onConsumedPendingFile: () => void;
}

export const VerifyApkView: React.FC<VerifyApkViewProps> = ({
  pendingFileToInspect,
  onConsumedPendingFile,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ApkInspectionSummary | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const runVerify = async (file: File) => {
    setErrorMsg(null);
    setIsVerifying(true);
    try {
      const summary = await inspectAndVerifyApk(file);
      setResult(summary);
    } catch (err) {
      setResult(null);
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca dan memverifikasi file APK.');
    } finally {
      setIsVerifying(false);
    }
  };

  useEffect(() => {
    if (pendingFileToInspect) {
      runVerify(pendingFileToInspect);
      onConsumedPendingFile();
    }
  }, [pendingFileToInspect, onConsumedPendingFile]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) runVerify(f);
  };

  const copyText = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const hasAnySig = Boolean(
    result && (result.hasV1Signature || result.hasV2Signature || result.hasV3Signature)
  );
  const overallValid =
    result &&
    ((result.hasV3Signature && result.v3Valid === true) ||
      (result.hasV2Signature && result.v2Valid === true) ||
      (result.hasV1Signature &&
        result.v1Valid === true &&
        !result.hasV2Signature &&
        !result.hasV3Signature)) &&
    result.v3Valid !== false &&
    result.v2Valid !== false &&
    result.v1Valid !== false;

  return (
    <div className="space-y-6">
      <input
        ref={inputRef}
        type="file"
        accept=".apk,application/vnd.android.package-archive"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) runVerify(f);
          e.target.value = '';
        }}
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-lg border border-dashed transition-colors px-6 py-8 text-center ${
          isDragging
            ? 'border-teal-600 bg-teal-50/60 dark:bg-teal-950/30'
            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-600'
        }`}
      >
        <div className="mx-auto w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300">
          {isVerifying ? (
            <Loader2 className="w-5 h-5 animate-spin text-teal-700 dark:text-teal-400" />
          ) : (
            <Upload className="w-5 h-5" />
          )}
        </div>
        <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
          {isVerifying ? 'Memverifikasi integritas & tanda tangan…' : 'Pilih atau seret file APK untuk diverifikasi'}
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Memeriksa digest chunked SHA-256 &amp; tanda tangan RSA skema v2/v3, blok PKCS#7 skema v1 (seperti AED.RSA), detail sertifikat, serta perataan zipalign 4-byte.
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={isVerifying}
          className="mt-4 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
        >
          Pilih File APK
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-4 py-3 text-xs text-red-800 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 text-red-700 dark:text-red-400 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {result && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              {overallValid ? (
                <ShieldCheck className="w-6 h-6 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-6 h-6 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {result.fileName}
                </h3>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {overallValid
                    ? 'Tanda tangan kriptografi valid dan integritas file sesuai.'
                    : hasAnySig
                      ? 'Ditemukan masalah pada salah satu skema tanda tangan.'
                      : 'File APK ini belum memiliki tanda tangan v1, v2, maupun v3.'}
                </p>
              </div>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0 text-left sm:text-right space-y-0.5">
              <div>
                {formatBytes(result.fileSize)} · {result.totalEntries} entri
              </div>
              {(result.targetSdkVersion || result.minSdkVersion) && (
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Target: {formatAndroidApiLabel(result.targetSdkVersion)}
                  {result.minSdkVersion ? ` · Min: API ${result.minSdkVersion}` : ''}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="p-5 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">Skema v3 (APK Sig Block)</p>
              {result.hasV3Signature ? (
                result.v3Valid ? (
                  <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Valid
                  </p>
                ) : (
                  <p className="text-sm font-semibold text-red-700 dark:text-red-400 inline-flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    Tidak Valid
                  </p>
                )
              ) : (
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">Tidak ada</p>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {result.v3Error ||
                  (result.v3AlgorithmNames.length > 0
                    ? `${result.v3AlgorithmNames.join(', ')}${
                        result.v3MinSdkVersion ? ` · API ${result.v3MinSdkVersion}+` : ''
                      }`
                    : 'Blok v3 tidak ditemukan')}
              </p>
            </div>

            <div className="p-5 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">Skema v2 (APK Sig Block)</p>
              {result.hasV2Signature ? (
                result.v2Valid ? (
                  <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Valid
                  </p>
                ) : (
                  <p className="text-sm font-semibold text-red-700 dark:text-red-400 inline-flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    Tidak Valid
                  </p>
                )
              ) : (
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">Tidak ada</p>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {result.v2Error ||
                  (result.v2AlgorithmNames.length > 0
                    ? result.v2AlgorithmNames.join(', ')
                    : 'Blok v2 tidak ditemukan')}
              </p>
            </div>

            <div className="p-5 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">Skema v1 (JAR / PKCS#7)</p>
              {result.hasV1Signature ? (
                result.v1Valid ? (
                  <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Ditemukan &amp; Terbaca
                  </p>
                ) : (
                  <p className="text-sm font-semibold text-red-700 dark:text-red-400 inline-flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    Rusak
                  </p>
                )
              ) : (
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">Tidak ada</p>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {result.v1Error ||
                  (result.v1SignatureFiles.length > 0
                    ? result.v1SignatureFiles.join(', ')
                    : 'Tidak ada MANIFEST.MF / *.SF')}
              </p>
            </div>

            <div className="p-5 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">Zipalign 4-byte</p>
              {result.isAligned4 ? (
                <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Selaras (Aligned)
                </p>
              ) : (
                <p className="text-sm font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  {result.unalignedCount} file belum selaras
                </p>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {result.isAligned4
                  ? 'Semua file tak terkompresi selaras 4 byte'
                  : `Contoh: ${result.unalignedSamples.join(', ')}`}
              </p>
            </div>
          </div>

          {result.signerCerts.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {result.signerCerts.map((cert, idx) => (
                <div
                  key={`${cert.scheme}-${idx}`}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                >
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Sertifikat Penandatangan ({cert.scheme.toUpperCase()})
                    </h4>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      RSA {cert.keyBits}-bit
                    </span>
                  </div>
                  <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    <div className="px-5 py-2.5 space-y-1">
                      <dt className="text-slate-500 dark:text-slate-400">Subject DN</dt>
                      <dd className="font-mono text-[11px] text-slate-900 dark:text-slate-100 break-words">
                        {[
                          cert.subjectCN ? `CN=${cert.subjectCN}` : '',
                          cert.subjectOU ? `OU=${cert.subjectOU}` : '',
                          cert.subjectO ? `O=${cert.subjectO}` : '',
                          cert.subjectC ? `C=${cert.subjectC}` : '',
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </dd>
                    </div>
                    <div className="px-5 py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">CN (Nama)</dt>
                      <dd className="text-slate-900 dark:text-slate-100 font-medium text-right break-all">
                        {cert.subjectCN}
                      </dd>
                    </div>
                    {cert.subjectOU && (
                      <div className="px-5 py-2.5 flex justify-between gap-4">
                        <dt className="text-slate-500 dark:text-slate-400 shrink-0">OU (Unit)</dt>
                        <dd className="text-slate-900 dark:text-slate-100 text-right">{cert.subjectOU}</dd>
                      </div>
                    )}
                    {cert.subjectO && (
                      <div className="px-5 py-2.5 flex justify-between gap-4">
                        <dt className="text-slate-500 dark:text-slate-400 shrink-0">O (Organisasi)</dt>
                        <dd className="text-slate-900 dark:text-slate-100 text-right">{cert.subjectO}</dd>
                      </div>
                    )}
                    {cert.subjectC && (
                      <div className="px-5 py-2.5 flex justify-between gap-4">
                        <dt className="text-slate-500 dark:text-slate-400 shrink-0">C (Negara)</dt>
                        <dd className="text-slate-900 dark:text-slate-100 font-mono text-right">{cert.subjectC}</dd>
                      </div>
                    )}
                    <div className="px-5 py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">Berlaku</dt>
                      <dd
                        className={`font-mono tabular-nums text-right ${
                          cert.isExpired ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {formatDateID(cert.notBefore)} – {formatDateID(cert.notAfter)}
                      </dd>
                    </div>
                    <div className="px-5 py-2.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <dt className="text-slate-500 dark:text-slate-400">SHA-256</dt>
                        <button
                          type="button"
                          onClick={() => copyText(cert.sha256Fingerprint, `s256-${idx}`)}
                          className="text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === `s256-${idx}` ? (
                            <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedKey === `s256-${idx}` ? 'Disalin' : 'Salin'}</span>
                        </button>
                      </div>
                      <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                        {cert.sha256Fingerprint}
                      </dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Isi Arsip APK</h4>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                AndroidManifest: {result.hasAndroidManifest ? 'Ada' : 'Tidak ada'}
                <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                DEX: {result.dexCount}
                <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                resources.arsc: {result.hasResourcesArsc ? 'Ada' : 'Tidak ada'}
                {result.abis.length > 0 && (
                  <>
                    <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                    ABI: {result.abis.join(', ')}
                  </>
                )}
              </div>
            </div>
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-medium">
                  <tr>
                    <th className="py-2 pl-5 pr-3">Nama Entri</th>
                    <th className="py-2 px-3 whitespace-nowrap">Metode</th>
                    <th className="py-2 px-3 text-right whitespace-nowrap">Ukuran Asli</th>
                    <th className="py-2 px-3 text-right whitespace-nowrap">Terkompresi</th>
                    <th className="py-2 pl-3 pr-5 text-right whitespace-nowrap">Zipalign</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {result.entriesPreview.map((entry) => (
                    <tr key={entry.name} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 pl-5 pr-3 font-mono text-slate-800 dark:text-slate-200 truncate max-w-md">
                        {entry.name}
                      </td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {entry.method === 0 ? 'Stored' : entry.method === 8 ? 'Deflate' : entry.method}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatBytes(entry.uncompressedSize)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatBytes(entry.compressedSize)}
                      </td>
                      <td
                        className={`py-2 pl-3 pr-5 text-right whitespace-nowrap ${
                          entry.aligned4
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400 font-medium'
                        }`}
                      >
                        {entry.aligned4 ? 'Selaras' : 'Belum'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {result.totalEntries > result.entriesPreview.length && (
              <div className="px-5 py-2.5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                Menampilkan {result.entriesPreview.length} dari {result.totalEntries} entri.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
