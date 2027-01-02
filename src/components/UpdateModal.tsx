import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  GitBranch,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { LanguageMode } from '../types';
import { formatBytes, formatDateID, formatDateTimeID } from '../lib/format';
import { tr } from '../lib/i18n';
import {
  formatVersionTag,
  getDefaultGitHubRepo,
  isSafeGitHubUrl,
  parseGitHubRepo,
  tryOpenInNativeBrowser,
  UpdateCheckResult,
  UpdateSettings,
} from '../lib/updateChecker';

interface UpdateModalProps {
  lang: LanguageMode;
  open: boolean;
  currentVersion: string;
  settings: UpdateSettings;
  effectiveRepo: string;
  result: UpdateCheckResult | null;
  isChecking: boolean;
  onClose: () => void;
  onCheckNow: (repoOverride?: string) => void;
  onSaveSettings: (patch: Partial<UpdateSettings>) => void;
  onDismissVersion: (tag: string) => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  lang,
  open,
  currentVersion,
  settings,
  effectiveRepo,
  result,
  isChecking,
  onClose,
  onCheckNow,
  onSaveSettings,
  onDismissVersion,
}) => {
  const [repoInput, setRepoInput] = useState(settings.repo || effectiveRepo);
  const [repoError, setRepoError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRepoInput(settings.repo || effectiveRepo);
    setRepoError(null);
  }, [open, settings.repo, effectiveRepo]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const builtInRepo = getDefaultGitHubRepo();

  const handleSaveAndCheck = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = repoInput.trim();
    if (!trimmed) {
      setRepoError(null);
      onSaveSettings({ repo: '', dismissedTag: '' });
      if (builtInRepo) {
        onCheckNow(builtInRepo);
      }
      return;
    }

    const parsed = parseGitHubRepo(trimmed);
    if (!parsed) {
      setRepoError(
        tr(
          lang,
          'Format tidak valid. Gunakan owner/nama-repo atau tautan https://github.com/owner/nama-repo.',
          'Invalid format. Use owner/repo-name or https://github.com/owner/repo-name.'
        )
      );
      return;
    }

    setRepoError(null);
    setRepoInput(parsed);
    onSaveSettings({ repo: parsed, dismissedTag: '' });
    onCheckNow(parsed);
  };

  const handleExternalClick = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (tryOpenInNativeBrowser(url)) {
      e.preventDefault();
    }
  };

  const releaseLines = result?.releaseNotes
    ? result.releaseNotes
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12)
    : [];

  const showApkDownload = Boolean(
    result?.apkAsset && isSafeGitHubUrl(result.apkAsset.downloadUrl)
  );
  const showReleasePage = Boolean(result?.htmlUrl && isSafeGitHubUrl(result.htmlUrl));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ArrowUpCircle className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h2
              id="update-modal-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
            >
              {tr(lang, 'Pembaruan Aplikasi', 'App Updates')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr(lang, 'Tutup dialog', 'Close dialog')}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-sm text-slate-600 dark:text-slate-300">
          {/* Current version & check trigger */}
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {tr(lang, 'Versi terpasang saat ini', 'Currently installed version')}
              </p>
              <p className="font-mono text-base font-semibold text-slate-900 dark:text-slate-100">
                {formatVersionTag(currentVersion)}
              </p>
              {effectiveRepo && (
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                  <GitBranch className="w-3 h-3 shrink-0" />
                  <span className="font-mono truncate">{effectiveRepo}</span>
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onCheckNow()}
              disabled={isChecking || !effectiveRepo}
              className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isChecking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {isChecking
                  ? tr(lang, 'Memeriksa…', 'Checking…')
                  : tr(lang, 'Periksa Sekarang', 'Check Now')}
              </span>
            </button>
          </div>

          {/* Status section */}
          {isChecking && !result && (
            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center gap-3 text-xs">
              <Loader2 className="w-4 h-4 text-teal-700 dark:text-teal-400 animate-spin shrink-0" />
              <span>
                {tr(
                  lang,
                  'Menghubungi GitHub Releases untuk memeriksa versi terbaru…',
                  'Checking GitHub Releases for the latest version…'
                )}
              </span>
            </div>
          )}

          {result?.status === 'update_available' && (
            <div className="p-4 rounded-lg border border-teal-200 dark:border-teal-800/80 bg-teal-50/70 dark:bg-teal-950/30 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-teal-800 dark:text-teal-300">
                    {tr(lang, 'Pembaruan Baru Tersedia', 'New Update Available')}
                  </p>
                  <p className="font-display text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatVersionTag(result.latestVersion)}
                    {result.releaseName &&
                      result.releaseName !== formatVersionTag(result.latestVersion) && (
                        <span className="font-sans text-xs font-normal text-slate-500 dark:text-slate-400 ml-2">
                          {result.releaseName}
                        </span>
                      )}
                  </p>
                  {result.publishedAt && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {tr(lang, 'Dirilis pada', 'Released on')} {formatDateID(result.publishedAt)}
                    </p>
                  )}
                </div>
                <ArrowUpCircle className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
              </div>

              {releaseLines.length > 0 && (
                <div className="pt-2 border-t border-teal-200/70 dark:border-teal-800/50 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {tr(lang, 'Catatan Rilis:', 'Release Notes:')}
                  </p>
                  <div className="max-h-32 overflow-y-auto space-y-1 pr-1 leading-relaxed">
                    {releaseLines.map((line, idx) => (
                      <p key={idx} className="break-words">
                        {line.replace(/^#+\s*/, '')}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {result.apkAsset && (
                <div className="pt-2 border-t border-teal-200/70 dark:border-teal-800/50 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-mono truncate">{result.apkAsset.name}</span>
                  {result.apkAsset.size > 0 && (
                    <span className="font-mono shrink-0 text-slate-500 dark:text-slate-400">
                      {formatBytes(result.apkAsset.size)}
                    </span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {showApkDownload && result.apkAsset && (
                  <a
                    href={result.apkAsset.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleExternalClick(e, result.apkAsset!.downloadUrl)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{tr(lang, 'Unduh APK Terbaru', 'Download Latest APK')}</span>
                  </a>
                )}
                {showReleasePage && result.htmlUrl && (
                  <a
                    href={result.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleExternalClick(e, result.htmlUrl!)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>{tr(lang, 'Buka GitHub Release', 'Open GitHub Release')}</span>
                  </a>
                )}
                {result.latestVersion && (
                  <button
                    type="button"
                    onClick={() => onDismissVersion(result.latestVersion!)}
                    className="ml-auto text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    {tr(lang, 'Lewati versi ini', 'Skip this version')}
                  </button>
                )}
              </div>
            </div>
          )}

          {result?.status === 'up_to_date' && (
            <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-start gap-2.5 text-xs text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <p className="font-semibold">
                  {tr(lang, 'Aplikasi sudah menggunakan versi terbaru.', 'You are on the latest version.')}
                </p>
                <p className="text-emerald-800/80 dark:text-emerald-300/80">
                  {tr(lang, 'Rilis terbaru di GitHub:', 'Latest GitHub release:')}{' '}
                  <span className="font-mono font-medium">{formatVersionTag(result.latestVersion)}</span>
                  {result.checkedAt > 0 && ` · ${formatDateTimeID(result.checkedAt)}`}
                </p>
              </div>
            </div>
          )}

          {result &&
            (result.status === 'no_release' ||
              result.status === 'error' ||
              result.status === 'unconfigured') && (
              <div className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0 flex-1">
                  <p className="leading-relaxed">
                    {result.errorMessage ||
                      tr(
                        lang,
                        'Tidak dapat memeriksa pembaruan saat ini.',
                        'Unable to check for updates right now.'
                      )}
                  </p>
                  {showReleasePage && result.htmlUrl && (
                    <a
                      href={result.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => handleExternalClick(e, result.htmlUrl!)}
                      className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                    >
                      <span>{tr(lang, 'Lihat halaman Releases', 'View Releases page')}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  )}
                </div>
              </div>
            )}

          {!result && !isChecking && !effectiveRepo && (
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {tr(
                lang,
                'Masukkan repositori GitHub publik tempat SigPack dirilis agar aplikasi dapat memeriksa update otomatis. Saat APK atau GitHub Pages dibangun melalui GitHub Actions, repositori akan terisi otomatis.',
                'Enter the public GitHub repository where SigPack is released so the app can check for updates automatically. Builds made with GitHub Actions fill this in automatically.'
              )}
            </div>
          )}

          {/* Settings form */}
          <form
            onSubmit={handleSaveAndCheck}
            className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3"
          >
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  {tr(lang, 'Periksa update otomatis saat dibuka', 'Auto-check updates on launch')}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tr(
                    lang,
                    'Cek rilis terbaru di GitHub secara berkala tanpa mengganggu alur kerja.',
                    'Checks latest GitHub releases periodically in the background.'
                  )}
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoCheck}
                onChange={(e) => onSaveSettings({ autoCheck: e.target.checked })}
                className="w-4 h-4 accent-teal-700 cursor-pointer shrink-0"
              />
            </label>

            <div className="space-y-1.5">
              <label
                htmlFor="github-repo-input"
                className="block text-xs font-medium text-slate-900 dark:text-slate-100"
              >
                {tr(lang, 'Repositori GitHub (Release)', 'GitHub Repository (Releases)')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="github-repo-input"
                  type="text"
                  value={repoInput}
                  onChange={(e) => {
                    setRepoInput(e.target.value);
                    if (repoError) setRepoError(null);
                  }}
                  placeholder="username/sigpack"
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {tr(lang, 'Simpan & Cek', 'Save & Check')}
                </button>
              </div>
              {repoError && (
                <p className="text-[11px] text-red-600 dark:text-red-400">{repoError}</p>
              )}
              {!repoError && builtInRepo && !settings.repo && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tr(lang, 'Terdeteksi otomatis dari build:', 'Auto-detected from build:')}{' '}
                  <span className="font-mono">{builtInRepo}</span>
                </p>
              )}
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-4">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {result && result.checkedAt > 0
              ? `${tr(lang, 'Terakhir dicek:', 'Last checked:')} ${formatDateTimeID(result.checkedAt)}`
              : tr(lang, 'Terhubung ke GitHub Releases API', 'Connected to GitHub Releases API')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {tr(lang, 'Tutup', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
};
