import React, { useEffect } from 'react';
import { LogOut, X } from 'lucide-react';
import { LanguageMode } from '../types';
import { tr } from '../lib/i18n';

interface ExitConfirmDialogProps {
  lang?: LanguageMode;
  open: boolean;
  onCancel: () => void;
  onConfirmExit: () => void;
}

export const ExitConfirmDialog: React.FC<ExitConfirmDialogProps> = ({
  lang = 'id',
  open,
  onCancel,
  onConfirmExit,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[1px]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="exit-dialog-title"
      aria-describedby="exit-dialog-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LogOut className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
            <h2
              id="exit-dialog-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {tr(lang, 'Keluar dari Aplikasi?', 'Exit Application?')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={tr(lang, 'Batal keluar', 'Cancel exit')}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4">
          <p
            id="exit-dialog-desc"
            className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed"
          >
            {tr(
              lang,
              'Apakah Anda yakin ingin keluar dari SigPack? Antrean APK yang belum disimpan akan ditutup.',
              'Are you sure you want to exit SigPack? Any unsaved APK queue will be closed.'
            )}
          </p>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {tr(lang, 'Batal', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirmExit}
            className="px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {tr(lang, 'Ya, Keluar', 'Yes, Exit')}
          </button>
        </div>
      </div>
    </div>
  );
};
