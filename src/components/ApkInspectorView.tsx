import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  Loader2,
  Pencil,
  Replace,
  RotateCcw,
  Save,
  ScanSearch,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ActiveSigningMaterial,
} from '../lib/certManager';
import {
  analyzeApkForInspector,
  ApkEntryCategory,
  ApkInspectorReport,
  isLikelyBinaryContent,
  normalizeFolderPath,
  PendingEntryReplacement,
  readApkEntryBytes,
  rebuildAndSignApk,
} from '../lib/apkInspector';
import {
  formatAndroidApiLabel,
  ManifestPatchRequest,
} from '../lib/axmlPatcher';
import { ensureSigPackFileName, formatBytes } from '../lib/format';
import { tr } from '../lib/i18n';
import { triggerBlobDownload } from '../lib/storage';
import { LanguageMode, SigningOptions } from '../types';

interface ApkInspectorViewProps {
  lang: LanguageMode;
  activeCertMaterial: ActiveSigningMaterial | null;
  options: SigningOptions;
  onSendToVerify: (file: File) => void;
  onToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}

type InspectorSubTab = 'overview' | 'manifest' | 'files';
type FileSort = 'size_desc' | 'size_asc' | 'name_asc';

interface ManifestDraft {
  packageName: string;
  versionCode: string;
  versionName: string;
  minSdkVersion: string;
  targetSdkVersion: string;
  compileSdkVersion: string;
  debuggable: boolean | undefined;
  allowBackup: boolean | undefined;
  removedPermissions: Set<string>;
}

interface TextEditorModalState {
  entryName: string;
  content: string;
  originalContent: string;
  isNew: boolean;
}

const CATEGORY_META: Record<
  ApkEntryCategory,
  { id: string; en: string; bar: string; dot: string }
> = {
  dex: { id: 'DEX / Kode', en: 'DEX / Code', bar: 'bg-teal-600', dot: 'bg-teal-600' },
  native: { id: 'Native Libs (.so)', en: 'Native Libs (.so)', bar: 'bg-indigo-600', dot: 'bg-indigo-600' },
  resources: { id: 'Sumber Daya (res)', en: 'Resources (res)', bar: 'bg-amber-500', dot: 'bg-amber-500' },
  assets: { id: 'Aset (assets)', en: 'Assets (assets)', bar: 'bg-emerald-600', dot: 'bg-emerald-600' },
  meta: { id: 'META-INF', en: 'META-INF', bar: 'bg-slate-400', dot: 'bg-slate-400' },
  manifest: { id: 'Manifest', en: 'Manifest', bar: 'bg-rose-500', dot: 'bg-rose-500' },
  other: { id: 'Lainnya', en: 'Other', bar: 'bg-sky-500', dot: 'bg-sky-500' },
};

function makeDraftFromReport(report: ApkInspectorReport): ManifestDraft {
  const m = report.manifest;
  return {
    packageName: m?.packageName ?? '',
    versionCode: m?.versionCode !== undefined ? String(m.versionCode) : '',
    versionName: m?.versionName ?? '',
    minSdkVersion: m?.minSdkVersion !== undefined ? String(m.minSdkVersion) : '',
    targetSdkVersion: m?.targetSdkVersion !== undefined ? String(m.targetSdkVersion) : '',
    compileSdkVersion: m?.compileSdkVersion !== undefined ? String(m.compileSdkVersion) : '',
    debuggable: m?.debuggable,
    allowBackup: m?.allowBackup,
    removedPermissions: new Set<string>(),
  };
}

function deriveEditedOutputName(originalName: string): string {
  const clean = originalName.replace(/\.apk$/i, '').replace(/-SigPack-(signed|edited)$/i, '');
  return ensureSigPackFileName(`${clean}-SigPack-edited.apk`, '.apk');
}

function baseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export const ApkInspectorView: React.FC<ApkInspectorViewProps> = ({
  lang,
  activeCertMaterial,
  options,
  onSendToVerify,
  onToast,
}) => {
  const apkInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const addFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingReplaceTargetRef = useRef<string | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [report, setReport] = useState<ApkInspectorReport | null>(null);
  const [subTab, setSubTab] = useState<InspectorSubTab>('overview');

  // Manifest editor state
  const [draft, setDraft] = useState<ManifestDraft | null>(null);
  const [permQuery, setPermQuery] = useState('');
  const [showComponents, setShowComponents] = useState(false);

  // Entry explorer & editing state
  const [explorerMode, setExplorerMode] = useState<'files' | 'folders'>('files');
  const [fileQuery, setFileQuery] = useState('');
  const [fileCategory, setFileCategory] = useState<'all' | ApkEntryCategory>('all');
  const [fileSort, setFileSort] = useState<FileSort>('size_desc');
  const [visibleLimit, setVisibleLimit] = useState(80);
  const [replacements, setReplacements] = useState<Map<string, PendingEntryReplacement>>(new Map());
  const [deletions, setDeletions] = useState<Set<string>>(new Set());
  const [renames, setRenames] = useState<Map<string, string>>(new Map());

  // Modals
  const [textEditor, setTextEditor] = useState<TextEditorModalState | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addTargetPath, setAddTargetPath] = useState('assets/');
  const [addMode, setAddMode] = useState<'text' | 'file'>('text');
  const [addTextContent, setAddTextContent] = useState('');
  const [addSelectedFile, setAddSelectedFile] = useState<File | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderPath, setNewFolderPath] = useState('assets/');
  const [renameFolderTarget, setRenameFolderTarget] = useState<string | null>(null);
  const [renameFolderInput, setRenameFolderInput] = useState('');

  // Rebuild state
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [rebuildProgress, setRebuildProgress] = useState(0);
  const [rebuildStage, setRebuildStage] = useState('');
  const [lastResult, setLastResult] = useState<{
    blob: Blob;
    fileName: string;
    size: number;
    schemes: ('v1' | 'v2' | 'v3')[];
    savedPath: string | null;
    summary: string;
  } | null>(null);

  const loadApk = async (file: File) => {
    setIsLoading(true);
    setLoadError(null);
    setLastResult(null);
    try {
      const nextReport = await analyzeApkForInspector(file);
      setReport(nextReport);
      setDraft(makeDraftFromReport(nextReport));
      setReplacements(new Map());
      setDeletions(new Set());
      setRenames(new Map());
      setExplorerMode('files');
      setFileQuery('');
      setFileCategory('all');
      setVisibleLimit(80);
      setPermQuery('');
      setSubTab('overview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : tr(lang, 'Gagal membaca struktur APK.', 'Failed to read APK structure.');
      setLoadError(msg);
      onToast('error', msg);
    } finally {
      setIsLoading(false);
    }
  };

  // Compute pending manifest patch diff
  const manifestDiff = useMemo<{ patch: ManifestPatchRequest | null; count: number }>(() => {
    if (!report?.manifest || !draft) return { patch: null, count: 0 };
    const m = report.manifest;
    const patch: ManifestPatchRequest = {};
    let count = 0;

    if (draft.packageName.trim() && draft.packageName.trim() !== (m.packageName ?? '')) {
      patch.packageName = draft.packageName.trim();
      count++;
    }
    const vc = parseInt(draft.versionCode, 10);
    if (draft.versionCode.trim() !== '' && Number.isFinite(vc) && vc >= 1 && vc !== m.versionCode) {
      patch.versionCode = vc;
      count++;
    }
    if (draft.versionName.trim() && draft.versionName !== (m.versionName ?? '')) {
      patch.versionName = draft.versionName;
      count++;
    }
    const minSdk = parseInt(draft.minSdkVersion, 10);
    if (draft.minSdkVersion.trim() !== '' && Number.isFinite(minSdk) && minSdk >= 1 && minSdk !== m.minSdkVersion) {
      patch.minSdkVersion = minSdk;
      count++;
    }
    const targetSdk = parseInt(draft.targetSdkVersion, 10);
    if (draft.targetSdkVersion.trim() !== '' && Number.isFinite(targetSdk) && targetSdk >= 1 && targetSdk !== m.targetSdkVersion) {
      patch.targetSdkVersion = targetSdk;
      count++;
    }
    const compileSdk = parseInt(draft.compileSdkVersion, 10);
    if (draft.compileSdkVersion.trim() !== '' && Number.isFinite(compileSdk) && compileSdk >= 1 && compileSdk !== m.compileSdkVersion) {
      patch.compileSdkVersion = compileSdk;
      count++;
    }
    if (m.hasDebuggableAttr && typeof draft.debuggable === 'boolean' && draft.debuggable !== m.debuggable) {
      patch.debuggable = draft.debuggable;
      count++;
    }
    if (m.hasAllowBackupAttr && typeof draft.allowBackup === 'boolean' && draft.allowBackup !== m.allowBackup) {
      patch.allowBackup = draft.allowBackup;
      count++;
    }
    if (draft.removedPermissions.size > 0) {
      patch.removePermissions = Array.from(draft.removedPermissions);
      count += draft.removedPermissions.size;
    }

    return { patch: count > 0 ? patch : null, count };
  }, [report, draft]);

  const totalPendingChanges =
    manifestDiff.count + replacements.size + deletions.size + renames.size;

  const filteredPermissions = useMemo(() => {
    const perms = report?.manifest?.permissions ?? [];
    const q = permQuery.trim().toLowerCase();
    if (!q) return perms;
    return perms.filter((p) => p.toLowerCase().includes(q));
  }, [report, permQuery]);

  // Folder summary list (both implicit path prefixes and explicit dir entries)
  const folderSummaries = useMemo(() => {
    if (!report) return [];
    const q = fileQuery.trim().toLowerCase();
    const map = new Map<
      string,
      {
        path: string;
        fileCount: number;
        totalSize: number;
        origCount: number;
        deletedOrigCount: number;
        hasNew: boolean;
        hasRenamed: boolean;
      }
    >();

    const ensureFolder = (folderPath: string) => {
      let row = map.get(folderPath);
      if (!row) {
        row = {
          path: folderPath,
          fileCount: 0,
          totalSize: 0,
          origCount: 0,
          deletedOrigCount: 0,
          hasNew: false,
          hasRenamed: false,
        };
        map.set(folderPath, row);
      }
      return row;
    };

    const addAncestors = (fullPath: string, size: number, isDir: boolean, flags: { orig?: boolean; deleted?: boolean; isNew?: boolean; isRenamed?: boolean }) => {
      const trimmed = isDir ? fullPath.replace(/\/+$/, '') : fullPath;
      const parts = trimmed.split('/');
      const depth = isDir ? parts.length : parts.length - 1;
      for (let i = 1; i <= depth; i++) {
        const folderPath = `${parts.slice(0, i).join('/')}/`;
        if (!folderPath || folderPath === '/') continue;
        const row = ensureFolder(folderPath);
        if (!isDir) {
          row.fileCount++;
          row.totalSize += size;
        }
        if (flags.orig) {
          row.origCount++;
          if (flags.deleted) row.deletedOrigCount++;
        }
        if (flags.isNew) row.hasNew = true;
        if (flags.isRenamed) row.hasRenamed = true;
      }
    };

    for (const e of report.entries) {
      const effName = renames.get(e.name) ?? e.name;
      const rep = replacements.get(e.name);
      const isDeleted = deletions.has(e.name);
      addAncestors(effName, rep ? rep.bytes.length : e.uncompressedSize, e.isDir, {
        orig: true,
        deleted: isDeleted,
        isRenamed: effName !== e.name,
      });
    }

    for (const [name, rep] of replacements.entries()) {
      if (!rep.isNew) continue;
      addAncestors(name, rep.bytes.length, name.endsWith('/'), {
        isNew: true,
      });
    }

    const list = Array.from(map.values()).map((row) => ({
      ...row,
      isAllDeleted: row.origCount > 0 && row.deletedOrigCount === row.origCount && !row.hasNew,
      isNewOnly: row.origCount === 0 && row.hasNew,
    }));

    return list
      .filter((row) => !q || row.path.toLowerCase().includes(q))
      .sort((a, b) => {
        if (a.isNewOnly !== b.isNewOnly) return a.isNewOnly ? -1 : 1;
        return a.path.localeCompare(b.path);
      });
  }, [report, replacements, deletions, renames, fileQuery]);

  // Combined entry list (original + newly added)
  const displayedEntries = useMemo(() => {
    if (!report) return [];
    const q = fileQuery.trim().toLowerCase();
    const list: Array<{
      name: string;
      displayName: string;
      category: ApkEntryCategory;
      method: number;
      uncompressedSize: number;
      compressedSize: number;
      aligned4: boolean;
      isDir: boolean;
      isTextExtension: boolean;
      isNew: boolean;
      isReplaced: boolean;
      isRenamed: boolean;
      isDeleted: boolean;
    }> = [];

    for (const e of report.entries) {
      const rep = replacements.get(e.name);
      const renamedTo = renames.get(e.name);
      const displayName = renamedTo ?? e.name;
      list.push({
        name: e.name,
        displayName,
        category: displayName.startsWith('assets/')
          ? 'assets'
          : displayName.startsWith('lib/')
            ? 'native'
            : displayName.startsWith('res/') || displayName === 'resources.arsc'
              ? 'resources'
              : displayName.startsWith('META-INF/')
                ? 'meta'
                : e.category,
        method: e.method,
        uncompressedSize: rep ? rep.bytes.length : e.uncompressedSize,
        compressedSize: rep ? rep.bytes.length : e.compressedSize,
        aligned4: e.aligned4,
        isDir: e.isDir,
        isTextExtension: e.isTextExtension,
        isNew: false,
        isReplaced: Boolean(rep),
        isRenamed: Boolean(renamedTo && renamedTo !== e.name),
        isDeleted: deletions.has(e.name),
      });
    }

    for (const [name, rep] of replacements.entries()) {
      if (!rep.isNew) continue;
      const isDir = name.endsWith('/');
      list.push({
        name,
        displayName: name,
        category: name.startsWith('assets/')
          ? 'assets'
          : name.startsWith('lib/')
            ? 'native'
            : name.startsWith('res/')
              ? 'resources'
              : 'other',
        method: 0,
        uncompressedSize: rep.bytes.length,
        compressedSize: rep.bytes.length,
        aligned4: true,
        isDir,
        isTextExtension: !isDir,
        isNew: true,
        isReplaced: false,
        isRenamed: false,
        isDeleted: false,
      });
    }

    const filtered = list.filter((item) => {
      if (fileCategory !== 'all' && item.category !== fileCategory) return false;
      if (q && !item.displayName.toLowerCase().includes(q) && !item.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
      if (fileSort === 'size_desc') return b.uncompressedSize - a.uncompressedSize;
      if (fileSort === 'size_asc') return a.uncompressedSize - b.uncompressedSize;
      return a.displayName.localeCompare(b.displayName);
    });

    return filtered;
  }, [report, replacements, deletions, renames, fileCategory, fileQuery, fileSort]);

  const handleOpenTextEditor = async (entryName: string) => {
    if (!report) return;
    try {
      const existingRep = replacements.get(entryName);
      const rawBytes = existingRep
        ? existingRep.bytes
        : await readApkEntryBytes(report.parsedZip, entryName);

      if (entryName === 'AndroidManifest.xml') {
        setSubTab('manifest');
        onToast(
          'info',
          tr(
            lang,
            'AndroidManifest.xml berbentuk biner (AXML). Gunakan tab Manifest & Editor untuk mengubahnya dengan aman.',
            'AndroidManifest.xml is binary (AXML). Use the Manifest & Editor tab to edit it safely.'
          )
        );
        return;
      }

      if (isLikelyBinaryContent(rawBytes)) {
        onToast(
          'info',
          tr(
            lang,
            'File ini berformat biner (bukan teks biasa). Gunakan tombol Ganti File untuk menimpanya.',
            'This file is binary (not plain text). Use Replace File to overwrite it.'
          )
        );
        return;
      }

      const text = new TextDecoder('utf-8', { fatal: false }).decode(rawBytes);
      setTextEditor({
        entryName,
        content: text,
        originalContent: text,
        isNew: Boolean(existingRep?.isNew),
      });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : tr(lang, 'Gagal membuka file.', 'Failed to open file.'));
    }
  };

  const handleSaveTextEditor = () => {
    if (!textEditor) return;
    const encoded = new TextEncoder().encode(textEditor.content);
    setReplacements((prev) => {
      const next = new Map(prev);
      next.set(textEditor.entryName, {
        name: textEditor.entryName,
        bytes: encoded,
        sourceLabel: tr(lang, 'diedit sebagai teks', 'edited as text'),
        isNew: textEditor.isNew,
      });
      return next;
    });
    setDeletions((prev) => {
      if (!prev.has(textEditor.entryName)) return prev;
      const next = new Set(prev);
      next.delete(textEditor.entryName);
      return next;
    });
    onToast(
      'success',
      tr(
        lang,
        `Perubahan "${textEditor.entryName}" masuk ke daftar simpan.`,
        `Changes to "${textEditor.entryName}" queued for rebuild.`
      )
    );
    setTextEditor(null);
  };

  const handleExtractEntry = async (entryName: string) => {
    if (!report) return;
    try {
      const existingRep = replacements.get(entryName);
      const rawBytes = existingRep
        ? existingRep.bytes
        : await readApkEntryBytes(report.parsedZip, entryName);
      const copy = new Uint8Array(rawBytes.byteLength);
      copy.set(rawBytes);
      const blob = new Blob([copy], { type: 'application/octet-stream' });
      const res = await triggerBlobDownload(
        blob,
        baseName(entryName),
        options.zipFolderName || 'SigPack-ekstrak'
      );
      onToast(
        'success',
        res.savedPath
          ? tr(lang, `Diekstrak ke ${res.savedPath}`, `Extracted to ${res.savedPath}`)
          : tr(lang, `Berhasil mengunduh ${baseName(entryName)}.`, `Downloaded ${baseName(entryName)}.`)
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : tr(lang, 'Gagal mengekstrak file.', 'Failed to extract file.'));
    }
  };

  const handleTriggerReplace = (entryName: string) => {
    pendingReplaceTargetRef.current = entryName;
    replaceInputRef.current?.click();
  };

  const handleReplaceFileSelected = async (file: File) => {
    const targetName = pendingReplaceTargetRef.current;
    pendingReplaceTargetRef.current = null;
    if (!targetName) return;

    const ab = await file.arrayBuffer();
    const bytes = new Uint8Array(ab);
    setReplacements((prev) => {
      const next = new Map(prev);
      const isNew = prev.get(targetName)?.isNew ?? false;
      next.set(targetName, {
        name: targetName,
        bytes,
        sourceLabel: file.name,
        isNew,
      });
      return next;
    });
    setDeletions((prev) => {
      if (!prev.has(targetName)) return prev;
      const next = new Set(prev);
      next.delete(targetName);
      return next;
    });
    onToast(
      'success',
      tr(
        lang,
        `"${targetName}" siap diganti dengan ${file.name}.`,
        `"${targetName}" queued to be replaced with ${file.name}.`
      )
    );
  };

  const handleToggleDelete = (entryName: string) => {
    if (entryName === 'AndroidManifest.xml') {
      onToast(
        'info',
        tr(
          lang,
          'AndroidManifest.xml tidak boleh dihapus.',
          'AndroidManifest.xml cannot be deleted.'
        )
      );
      return;
    }
    // If it was a newly added entry, just remove it from replacements
    const existingRep = replacements.get(entryName);
    if (existingRep?.isNew) {
      setReplacements((prev) => {
        const next = new Map(prev);
        next.delete(entryName);
        return next;
      });
      return;
    }

    setDeletions((prev) => {
      const next = new Set(prev);
      if (next.has(entryName)) {
        next.delete(entryName);
      } else {
        next.add(entryName);
      }
      return next;
    });
  };

  const handleUndoReplacement = (entryName: string) => {
    setReplacements((prev) => {
      const next = new Map(prev);
      next.delete(entryName);
      return next;
    });
  };

  const handleConfirmAddFile = async () => {
    const cleanPath = addTargetPath.trim().replace(/^\/+/, '');
    if (!cleanPath || cleanPath.endsWith('/')) {
      onToast(
        'error',
        tr(
          lang,
          'Masukkan path file lengkap di dalam APK, misalnya assets/config.json.',
          'Enter a full file path inside the APK, e.g. assets/config.json.'
        )
      );
      return;
    }

    let bytes: Uint8Array;
    let sourceLabel: string;
    if (addMode === 'file') {
      if (!addSelectedFile) {
        onToast('error', tr(lang, 'Pilih file lokal terlebih dahulu.', 'Select a local file first.'));
        return;
      }
      bytes = new Uint8Array(await addSelectedFile.arrayBuffer());
      sourceLabel = addSelectedFile.name;
    } else {
      bytes = new TextEncoder().encode(addTextContent);
      sourceLabel = tr(lang, 'file teks baru', 'new text file');
    }

    const existsInOriginal = report?.entries.some((e) => e.name === cleanPath) ?? false;
    setReplacements((prev) => {
      const next = new Map(prev);
      next.set(cleanPath, {
        name: cleanPath,
        bytes,
        sourceLabel,
        isNew: !existsInOriginal,
      });
      return next;
    });
    setDeletions((prev) => {
      if (!prev.has(cleanPath)) return prev;
      const next = new Set(prev);
      next.delete(cleanPath);
      return next;
    });

    setAddModalOpen(false);
    setAddTargetPath('assets/');
    setAddTextContent('');
    setAddSelectedFile(null);
    setSubTab('files');
    onToast(
      'success',
      tr(
        lang,
        `File "${cleanPath}" ditambahkan ke antrean simpan.`,
        `File "${cleanPath}" added to rebuild queue.`
      )
    );
  };

  const handleConfirmCreateFolder = () => {
    const folderPath = normalizeFolderPath(newFolderPath);
    if (!folderPath) {
      onToast(
        'error',
        tr(
          lang,
          'Masukkan nama/path folder yang valid, misalnya assets/custom/.',
          'Enter a valid folder path, e.g. assets/custom/.'
        )
      );
      return;
    }

    const alreadyExists =
      (report?.entries.some((e) => {
        if (deletions.has(e.name)) return false;
        const eff = renames.get(e.name) ?? e.name;
        return eff === folderPath || eff.startsWith(folderPath);
      }) ?? false) ||
      Array.from(replacements.keys()).some(
        (k) => k === folderPath || k.startsWith(folderPath)
      );

    if (alreadyExists) {
      onToast(
        'info',
        tr(lang, `Folder "${folderPath}" sudah ada.`, `Folder "${folderPath}" already exists.`)
      );
      setCreateFolderOpen(false);
      return;
    }

    setReplacements((prev) => {
      const next = new Map(prev);
      next.set(folderPath, {
        name: folderPath,
        bytes: new Uint8Array(0),
        sourceLabel: tr(lang, 'folder baru', 'new folder'),
        isNew: true,
      });
      return next;
    });

    setCreateFolderOpen(false);
    setNewFolderPath('assets/');
    setSubTab('files');
    setExplorerMode('folders');
    onToast(
      'success',
      tr(
        lang,
        `Folder "${folderPath}" dibuat dan masuk antrean simpan.`,
        `Folder "${folderPath}" created and queued for rebuild.`
      )
    );
  };

  const handleConfirmRenameFolder = () => {
    if (!report || !renameFolderTarget) return;
    const oldPrefix = normalizeFolderPath(renameFolderTarget);
    const newPrefix = normalizeFolderPath(renameFolderInput);

    if (!newPrefix) {
      onToast(
        'error',
        tr(lang, 'Nama folder baru tidak boleh kosong.', 'New folder name cannot be empty.')
      );
      return;
    }
    if (oldPrefix === newPrefix) {
      setRenameFolderTarget(null);
      return;
    }

    const nextRenames = new Map(renames);
    let movedCount = 0;
    for (const e of report.entries) {
      if (e.name === 'AndroidManifest.xml') continue;
      const currentPath = nextRenames.get(e.name) ?? e.name;
      if (currentPath === oldPrefix || currentPath.startsWith(oldPrefix)) {
        const suffix = currentPath.slice(oldPrefix.length);
        const updated = `${newPrefix}${suffix}`;
        if (updated === e.name) {
          nextRenames.delete(e.name);
        } else {
          nextRenames.set(e.name, updated);
        }
        movedCount++;
      }
    }

    const nextReplacements = new Map<string, PendingEntryReplacement>();
    for (const [key, val] of replacements.entries()) {
      if (val.isNew && (key === oldPrefix || key.startsWith(oldPrefix))) {
        const updated = `${newPrefix}${key.slice(oldPrefix.length)}`;
        nextReplacements.set(updated, { ...val, name: updated });
        movedCount++;
      } else {
        nextReplacements.set(key, val);
      }
    }

    setRenames(nextRenames);
    setReplacements(nextReplacements);
    setRenameFolderTarget(null);
    setRenameFolderInput('');
    onToast(
      'success',
      tr(
        lang,
        `Folder "${oldPrefix}" diubah menjadi "${newPrefix}" (${movedCount} entri).`,
        `Folder "${oldPrefix}" renamed to "${newPrefix}" (${movedCount} entries).`
      )
    );
  };

  const handleToggleDeleteFolder = (folderPath: string, isCurrentlyAllDeleted: boolean) => {
    if (!report) return;
    const prefix = normalizeFolderPath(folderPath);

    // Collect matching original entry names (never touch AndroidManifest.xml)
    const matchingOrig: string[] = [];
    for (const e of report.entries) {
      if (e.name === 'AndroidManifest.xml') continue;
      const eff = renames.get(e.name) ?? e.name;
      if (eff === prefix || eff.startsWith(prefix)) {
        matchingOrig.push(e.name);
      }
    }

    // Remove newly added entries inside this folder
    if (!isCurrentlyAllDeleted) {
      setReplacements((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [key, val] of prev.entries()) {
          if (val.isNew && (key === prefix || key.startsWith(prefix))) {
            next.delete(key);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }

    if (matchingOrig.length > 0) {
      setDeletions((prev) => {
        const next = new Set(prev);
        for (const origName of matchingOrig) {
          if (isCurrentlyAllDeleted) {
            next.delete(origName);
          } else {
            next.add(origName);
          }
        }
        return next;
      });
    }

    onToast(
      isCurrentlyAllDeleted ? 'info' : 'success',
      isCurrentlyAllDeleted
        ? tr(lang, `Folder "${prefix}" dipulihkan.`, `Folder "${prefix}" restored.`)
        : tr(
            lang,
            `Folder "${prefix}" ditandai untuk dihapus saat rebuild.`,
            `Folder "${prefix}" marked for deletion on rebuild.`
          )
    );
  };

  const handleRebuildAndSign = async () => {
    if (!report) return;
    if (!activeCertMaterial) {
      onToast(
        'error',
        tr(
          lang,
          'Belum ada sertifikat aktif. Buka menu Sertifikat Kustom terlebih dahulu.',
          'No active certificate. Open Custom Certificates first.'
        )
      );
      return;
    }
    if (!options.enableV1 && !options.enableV2 && !options.enableV3) {
      onToast(
        'error',
        tr(
          lang,
          'Aktifkan minimal satu skema tanda tangan (v1/v2/v3) di Pengaturan Output.',
          'Enable at least one signature scheme (v1/v2/v3) in Output Settings.'
        )
      );
      return;
    }

    setIsRebuilding(true);
    setRebuildProgress(0);
    setRebuildStage(tr(lang, 'Memulai proses…', 'Starting…'));
    try {
      const outName = deriveEditedOutputName(report.fileName);
      const res = await rebuildAndSignApk({
        report,
        manifestPatch: manifestDiff.patch,
        replacements,
        deletions,
        renames,
        material: activeCertMaterial,
        signingOptions: {
          enableV1: options.enableV1,
          enableV2: options.enableV2,
          enableV3: options.enableV3,
          enableZipAlign: options.enableZipAlign,
          pageAlignSo: options.pageAlignSo,
          stripExistingSignatures: true,
          signatureBaseName: options.signatureBaseName,
        },
        outputFileName: outName,
        onProgress: (p, label) => {
          setRebuildProgress(p);
          setRebuildStage(label);
        },
      });

      const dl = await triggerBlobDownload(
        res.signedBlob,
        res.outputFileName,
        options.zipFolderName
      );

      const parts: string[] = [];
      if (res.appliedManifestChanges.length > 0) {
        parts.push(
          tr(
            lang,
            `${res.appliedManifestChanges.length} ubah manifest`,
            `${res.appliedManifestChanges.length} manifest edit(s)`
          )
        );
      }
      if (res.replacedCount > 0) {
        parts.push(tr(lang, `${res.replacedCount} ganti file`, `${res.replacedCount} replaced`));
      }
      if (res.addedCount > 0) {
        parts.push(tr(lang, `${res.addedCount} tambah`, `${res.addedCount} added`));
      }
      if (res.renamedCount > 0) {
        parts.push(tr(lang, `${res.renamedCount} pindah/ubah nama`, `${res.renamedCount} renamed`));
      }
      if (res.deletedCount > 0) {
        parts.push(tr(lang, `${res.deletedCount} hapus`, `${res.deletedCount} deleted`));
      }
      const summary = parts.length > 0
        ? parts.join(', ')
        : tr(lang, 'ditandatangani ulang tanpa perubahan isi', 're-signed without content edits');

      setLastResult({
        blob: res.signedBlob,
        fileName: res.outputFileName,
        size: res.outputSize,
        schemes: res.schemes,
        savedPath: dl.savedPath,
        summary,
      });

      onToast(
        'success',
        dl.savedPath
          ? tr(lang, `Berhasil disimpan ke ${dl.savedPath}`, `Saved to ${dl.savedPath}`)
          : tr(lang, `${res.outputFileName} selesai dibangun & ditandatangani.`, `${res.outputFileName} rebuilt and signed.`)
      );
    } catch (err) {
      onToast(
        'error',
        err instanceof Error
          ? err.message
          : tr(lang, 'Gagal membangun ulang APK.', 'Failed to rebuild APK.')
      );
    } finally {
      setIsRebuilding(false);
    }
  };

  const handleReloadEditedApk = async () => {
    if (!lastResult) return;
    const f = new File([lastResult.blob], lastResult.fileName, {
      type: 'application/vnd.android.package-archive',
    });
    await loadApk(f);
  };

  const handleResetAllChanges = () => {
    if (!report) return;
    setDraft(makeDraftFromReport(report));
    setReplacements(new Map());
    setDeletions(new Set());
    setRenames(new Map());
    onToast('info', tr(lang, 'Semua perubahan tertunda dibatalkan.', 'All pending changes reverted.'));
  };

  const schemeLabel = [
    options.enableV1 ? 'v1' : null,
    options.enableV2 ? 'v2' : null,
    options.enableV3 ? 'v3' : null,
  ]
    .filter(Boolean)
    .join(' + ');

  return (
    <div className="space-y-6">
      {/* Hidden file inputs */}
      <input
        ref={apkInputRef}
        type="file"
        accept=".apk,application/vnd.android.package-archive"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void loadApk(f);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleReplaceFileSelected(f);
          e.target.value = '';
        }}
      />
      <input
        ref={addFileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            setAddSelectedFile(f);
            setAddTargetPath((prev) => {
              const trimmed = prev.trim();
              if (!trimmed || trimmed.endsWith('/')) {
                return `${trimmed}${f.name}`;
              }
              return trimmed;
            });
          }
          e.target.value = '';
        }}
      />

      {/* Top Upload / Loaded Header */}
      {!report ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void loadApk(f);
          }}
          className={`bg-white dark:bg-slate-900 border border-dashed rounded-lg px-6 py-12 text-center transition-colors ${
            isDragging
              ? 'border-teal-600 bg-teal-50/60 dark:bg-teal-950/30'
              : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
          }`}
        >
          <div className="mx-auto w-11 h-11 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-400 flex items-center justify-center">
            {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <ScanSearch className="w-5 h-5" />}
          </div>
          <h2 className="mt-4 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {tr(lang, 'Inspektor & Editor APK', 'APK Inspector & Editor')}
          </h2>
          <p className="mt-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-lg mx-auto leading-relaxed">
            {tr(
              lang,
              'Bedah isi file APK tanpa ekstrak manual: periksa ukuran terbesar, ABI native, izin aplikasi, serta ubah AndroidManifest.xml (SDK, versi, flag, hapus permission) maupun file di dalam APK — lalu langsung kemas & tandatangani ulang.',
              'Inspect APK contents without extracting: check largest files, native ABIs, permissions, and edit AndroidManifest.xml (SDK, version, flags, remove permissions) or files inside the APK — then rebuild and re-sign instantly.'
            )}
          </p>
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => apkInputRef.current?.click()}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              {isLoading
                ? tr(lang, 'Menganalisis APK…', 'Analyzing APK…')
                : tr(lang, 'Pilih File APK', 'Select APK File')}
            </button>
          </div>
          {loadError && (
            <div className="mt-4 inline-flex items-center gap-2 text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3 py-2 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Loaded APK Header + Action Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <ScanSearch className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                    {report.fileName}
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    ({formatBytes(report.fileSize)})
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-mono truncate">
                  {report.manifest?.packageName || tr(lang, 'Paket tidak terbaca', 'Package unavailable')}
                  {report.manifest?.versionName ? ` · v${report.manifest.versionName}` : ''}
                  {report.manifest?.versionCode !== undefined ? ` (${report.manifest.versionCode})` : ''}
                  {' · '}
                  {[
                    report.hasV1 ? 'V1' : null,
                    report.hasV2 ? 'V2' : null,
                    report.hasV3 ? 'V3' : null,
                  ]
                    .filter(Boolean)
                    .join(' + ') || tr(lang, 'Belum ditandatangani', 'Unsigned')}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => apkInputRef.current?.click()}
                  disabled={isRebuilding}
                  className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {tr(lang, 'Ganti APK', 'Change APK')}
                </button>
                {totalPendingChanges > 0 && !isRebuilding && (
                  <button
                    type="button"
                    onClick={handleResetAllChanges}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {tr(lang, 'Batalkan Ubah', 'Reset')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRebuildAndSign}
                  disabled={isRebuilding}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {isRebuilding ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  {totalPendingChanges > 0
                    ? tr(
                        lang,
                        `Simpan & Sign Ulang (${totalPendingChanges})`,
                        `Save & Re-Sign (${totalPendingChanges})`
                      )
                    : tr(lang, 'Kemas & Sign Ulang', 'Rebuild & Re-Sign')}
                </button>
              </div>
            </div>

            {isRebuilding && (
              <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs text-teal-800 dark:text-teal-300">
                  <span>{rebuildStage}</span>
                  <span className="font-mono tabular-nums">{rebuildProgress}%</span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all duration-150"
                    style={{ width: `${Math.max(4, rebuildProgress)}%` }}
                  />
                </div>
              </div>
            )}

            {lastResult && !isRebuilding && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-emerald-800 dark:text-emerald-300 min-w-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-400" />
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {lastResult.fileName} · {formatBytes(lastResult.size)} ({lastResult.schemes.join(' + ')})
                    </div>
                    <div className="text-emerald-700/90 dark:text-emerald-400/90 mt-0.5">
                      {lastResult.summary}
                      {lastResult.savedPath ? ` · ${lastResult.savedPath}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleReloadEditedApk()}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer"
                  >
                    {tr(lang, 'Muat Hasil', 'Open Result')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const f = new File([lastResult.blob], lastResult.fileName, {
                        type: 'application/vnd.android.package-archive',
                      });
                      onSendToVerify(f);
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/50 rounded-md cursor-pointer flex items-center gap-1"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {tr(lang, 'Verifikasi', 'Verify')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void triggerBlobDownload(
                        lastResult.blob,
                        lastResult.fileName,
                        options.zipFolderName
                      )
                    }
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {tr(lang, 'Unduh Lagi', 'Download')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Pending changes summary note */}
          {totalPendingChanges > 0 && (
            <div className="px-4 py-2.5 rounded-lg border border-amber-200 dark:border-amber-900/80 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>
                {tr(
                  lang,
                  `Terdapat ${totalPendingChanges} perubahan tertunda (${manifestDiff.count} manifest, ${replacements.size} ganti/tambah file, ${deletions.size} hapus file). Klik "Simpan & Sign Ulang" untuk mengemas dengan skema ${schemeLabel || 'v1+v2+v3'}.`,
                  `${totalPendingChanges} pending change(s) (${manifestDiff.count} manifest, ${replacements.size} replaced/added, ${deletions.size} deleted). Click "Save & Re-Sign" to rebuild with ${schemeLabel || 'v1+v2+v3'}.`
                )}
              </span>
            </div>
          )}

          {/* Sub-navigation tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-md">
              {(
                [
                  { id: 'overview', label: tr(lang, 'Ringkasan', 'Overview') },
                  {
                    id: 'manifest',
                    label:
                      manifestDiff.count > 0
                        ? `${tr(lang, 'Manifest & Editor', 'Manifest & Editor')} (${manifestDiff.count})`
                        : tr(lang, 'Manifest & Editor', 'Manifest & Editor'),
                  },
                  {
                    id: 'files',
                    label:
                      replacements.size + deletions.size + renames.size > 0
                        ? `${tr(lang, 'File Explorer', 'File Explorer')} (${replacements.size + deletions.size + renames.size})`
                        : tr(lang, 'File Explorer', 'File Explorer'),
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    subTab === tab.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {subTab === 'files' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewFolderPath('assets/');
                    setCreateFolderOpen(true);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  {tr(lang, 'Buat Folder', 'New Folder')}
                </button>
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/50 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  {tr(lang, 'Tambah File', 'Add File')}
                </button>
              </div>
            )}
          </div>

          {/* SUB-TAB: OVERVIEW */}
          {subTab === 'overview' && (
            <div className="space-y-6">
              {/* 4-column unboxed metrics */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
                <div className="px-5 py-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {tr(lang, 'Total Entri', 'Total Entries')}
                  </p>
                  <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {report.totalEntries}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {report.dexCount} DEX
                  </p>
                </div>
                <div className="px-5 py-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {tr(lang, 'Ukuran Ekstrak', 'Uncompressed')}
                  </p>
                  <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(report.totalUncompressedSize)}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {tr(lang, 'Terkompresi', 'Compressed')}: {formatBytes(report.totalCompressedSize)}
                  </p>
                </div>
                <div className="px-5 py-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {tr(lang, 'SDK Target / Min', 'Target / Min SDK')}
                  </p>
                  <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {report.manifest?.targetSdkVersion ?? '—'} / {report.manifest?.minSdkVersion ?? '—'}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {formatAndroidApiLabel(report.manifest?.targetSdkVersion)}
                  </p>
                </div>
                <div className="px-5 py-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {tr(lang, 'Izin (Permissions)', 'Permissions')}
                  </p>
                  <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {report.manifest?.permissions.length ?? 0}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {report.abis.length > 0
                      ? report.abis.map((a) => a.abi).join(', ')
                      : tr(lang, 'Universal (tanpa .so)', 'Universal (no .so)')}
                  </p>
                </div>
              </div>

              {/* Size breakdown bar */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    {tr(lang, 'Komposisi Ukuran APK', 'APK Size Breakdown')}
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatBytes(report.totalUncompressedSize)}
                  </span>
                </div>

                <div className="w-full h-3 rounded-full overflow-hidden flex bg-slate-100 dark:bg-slate-800">
                  {report.categories.map((cat) => (
                    <div
                      key={cat.category}
                      className={`${CATEGORY_META[cat.category].bar} h-full transition-all`}
                      style={{ width: `${Math.max(cat.percent > 0 ? 1 : 0, cat.percent)}%` }}
                      title={`${tr(lang, CATEGORY_META[cat.category].id, CATEGORY_META[cat.category].en)}: ${formatBytes(cat.uncompressedSize)} (${cat.percent}%)`}
                    />
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2.5">
                  {report.categories.map((cat) => (
                    <button
                      key={cat.category}
                      type="button"
                      onClick={() => {
                        setFileCategory(cat.category);
                        setSubTab('files');
                      }}
                      className="flex items-center justify-between gap-3 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 px-2 -mx-2 rounded-md transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${CATEGORY_META[cat.category].dot}`} />
                        <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                          {tr(lang, CATEGORY_META[cat.category].id, CATEGORY_META[cat.category].en)}
                        </span>
                        <span className="text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                          ({cat.count})
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                        {formatBytes(cat.uncompressedSize)} · {cat.percent}%
                      </span>
                    </button>
                  ))}
                </div>

                {report.abis.length > 0 && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                      {tr(lang, 'Arsitektur Native Library (ABI)', 'Native Library Architectures (ABI)')}
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {report.abis.map((a) => (
                        <div
                          key={a.abi}
                          className="px-3 py-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40"
                        >
                          <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {a.abi}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                            {a.count} .so · {formatBytes(a.uncompressedSize)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Top 10 largest files */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {tr(lang, '10 File Terbesar', 'Top 10 Largest Files')}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setSubTab('files')}
                    className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                  >
                    {tr(lang, 'Lihat Semua File', 'View All Files')}
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400 font-medium">
                        <th className="py-2.5 pl-5 pr-3">{tr(lang, 'Path File', 'File Path')}</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">{tr(lang, 'Ukuran Asli', 'Uncompressed')}</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">{tr(lang, 'Dalam APK', 'Compressed')}</th>
                        <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">{tr(lang, 'Aksi', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {report.largestFiles.map((f) => (
                        <tr key={f.name} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 pl-5 pr-3 font-mono text-slate-900 dark:text-slate-100 truncate max-w-md" title={f.name}>
                            {f.name}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatBytes(f.uncompressedSize)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatBytes(f.compressedSize)}
                          </td>
                          <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleTriggerReplace(f.name)}
                                title={tr(lang, 'Ganti file ini', 'Replace file')}
                                className="p-1.5 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                              >
                                <Replace className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleExtractEntry(f.name)}
                                title={tr(lang, 'Ekstrak file ini', 'Extract file')}
                                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SUB-TAB: MANIFEST & EDITOR */}
          {subTab === 'manifest' && (
            <div className="space-y-6">
              {!report.manifest || !draft ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 text-center">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {tr(lang, 'AndroidManifest.xml tidak dapat dibaca', 'AndroidManifest.xml could not be parsed')}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {tr(
                      lang,
                      'Pastikan APK memiliki AndroidManifest.xml berformat Android Binary XML (AXML) yang valid.',
                      'Make sure the APK contains a valid Android Binary XML (AXML) AndroidManifest.xml.'
                    )}
                  </p>
                </div>
              ) : (
                <>
                  {/* Identity & Version */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {tr(lang, 'Identitas, Versi & SDK', 'Identity, Version & SDK')}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {tr(
                            lang,
                            'Perubahan ditulis langsung secara biner (lossless) ke AndroidManifest.xml saat Anda menekan Simpan & Sign Ulang.',
                            'Changes are patched directly into binary AndroidManifest.xml when you click Save & Re-Sign.'
                          )}
                        </p>
                      </div>
                      {manifestDiff.count > 0 && (
                        <button
                          type="button"
                          onClick={() => setDraft(makeDraftFromReport(report))}
                          className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer whitespace-nowrap"
                        >
                          {tr(lang, 'Reset Manifest', 'Reset Manifest')}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <label className="block space-y-1.5 md:col-span-2">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          {tr(lang, 'Nama Paket (package)', 'Package Name')}
                        </span>
                        <input
                          type="text"
                          value={draft.packageName}
                          onChange={(e) => setDraft({ ...draft, packageName: e.target.value })}
                          placeholder="com.example.app"
                          className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-800 focus:border-teal-600 focus:outline-none"
                        />
                        {draft.packageName.trim() !== (report.manifest.packageName ?? '') && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-400">
                            {tr(
                              lang,
                              'Catatan: mengubah nama paket membuat aplikasi dianggap sebagai aplikasi berbeda oleh Android (tidak menimpa versi lama).',
                              'Note: changing the package name makes Android treat it as a separate app (clone).'
                            )}
                          </p>
                        )}
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          versionName
                        </span>
                        <input
                          type="text"
                          value={draft.versionName}
                          onChange={(e) => setDraft({ ...draft, versionName: e.target.value })}
                          placeholder="1.0.0"
                          className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-800 focus:border-teal-600 focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          versionCode
                        </span>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          value={draft.versionCode}
                          onChange={(e) => setDraft({ ...draft, versionCode: e.target.value })}
                          placeholder="1"
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-800 focus:border-teal-600 focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          minSdkVersion
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={40}
                          value={draft.minSdkVersion}
                          onChange={(e) => setDraft({ ...draft, minSdkVersion: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-800 focus:border-teal-600 focus:outline-none"
                        />
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          {formatAndroidApiLabel(parseInt(draft.minSdkVersion, 10))}
                        </span>
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          targetSdkVersion
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={40}
                          value={draft.targetSdkVersion}
                          onChange={(e) => setDraft({ ...draft, targetSdkVersion: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-800 focus:border-teal-600 focus:outline-none"
                        />
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          {formatAndroidApiLabel(parseInt(draft.targetSdkVersion, 10))}
                        </span>
                      </label>

                      {report.manifest.compileSdkVersion !== undefined && (
                        <label className="block space-y-1.5">
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            compileSdkVersion
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={40}
                            value={draft.compileSdkVersion}
                            onChange={(e) => setDraft({ ...draft, compileSdkVersion: e.target.value })}
                            className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-800 focus:border-teal-600 focus:outline-none"
                          />
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            {formatAndroidApiLabel(parseInt(draft.compileSdkVersion, 10))}
                          </span>
                        </label>
                      )}
                    </div>

                    {/* Boolean application flags */}
                    {(report.manifest.hasDebuggableAttr || report.manifest.hasAllowBackupAttr) && (
                      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {report.manifest.hasDebuggableAttr && (
                          <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md border border-slate-200 dark:border-slate-800 cursor-pointer">
                            <div>
                              <div className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100">
                                android:debuggable
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {tr(lang, 'Izinkan debugging USB / ADB', 'Allow USB / ADB debugging')}
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              checked={Boolean(draft.debuggable)}
                              onChange={(e) => setDraft({ ...draft, debuggable: e.target.checked })}
                              className="w-4 h-4 accent-teal-700 cursor-pointer"
                            />
                          </label>
                        )}
                        {report.manifest.hasAllowBackupAttr && (
                          <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md border border-slate-200 dark:border-slate-800 cursor-pointer">
                            <div>
                              <div className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100">
                                android:allowBackup
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {tr(lang, 'Izinkan backup data aplikasi', 'Allow app data backup')}
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              checked={Boolean(draft.allowBackup)}
                              onChange={(e) => setDraft({ ...draft, allowBackup: e.target.checked })}
                              className="w-4 h-4 accent-teal-700 cursor-pointer"
                            />
                          </label>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Permissions list with safe removal */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {tr(lang, 'Izin Aplikasi (uses-permission)', 'App Permissions (uses-permission)')} ({report.manifest.permissions.length})
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {tr(
                            lang,
                            'Klik ikon tempat sampah untuk menghapus izin dari manifest saat rebuild.',
                            'Click the trash icon to strip a permission from the manifest on rebuild.'
                          )}
                        </p>
                      </div>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={permQuery}
                          onChange={(e) => setPermQuery(e.target.value)}
                          placeholder={tr(lang, 'Cari permission…', 'Search permission…')}
                          className="w-full sm:w-56 pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-teal-600"
                        />
                      </div>
                    </div>

                    {filteredPermissions.length === 0 ? (
                      <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        {tr(lang, 'Tidak ada izin ditemukan.', 'No permissions found.')}
                      </div>
                    ) : (
                      <ul className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
                        {filteredPermissions.map((perm) => {
                          const removed = draft.removedPermissions.has(perm);
                          return (
                            <li
                              key={perm}
                              className={`px-5 py-2.5 flex items-center justify-between gap-3 text-xs ${
                                removed ? 'bg-red-50/50 dark:bg-red-950/20' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <span
                                className={`font-mono truncate ${
                                  removed
                                    ? 'line-through text-red-700 dark:text-red-400'
                                    : 'text-slate-800 dark:text-slate-200'
                                }`}
                                title={perm}
                              >
                                {perm}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = new Set(draft.removedPermissions);
                                  if (next.has(perm)) next.delete(perm);
                                  else next.add(perm);
                                  setDraft({ ...draft, removedPermissions: next });
                                }}
                                title={removed ? tr(lang, 'Pulihkan izin', 'Restore permission') : tr(lang, 'Hapus izin', 'Remove permission')}
                                className={`p-1.5 rounded cursor-pointer shrink-0 ${
                                  removed
                                    ? 'text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40'
                                    : 'text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                                }`}
                              >
                                {removed ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Component counts */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowComponents((v) => !v)}
                      className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer"
                    >
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {tr(lang, 'Komponen Aplikasi', 'App Components')}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                          {report.manifest.activities.length} Activity · {report.manifest.services.length} Service · {report.manifest.receivers.length} Receiver · {report.manifest.providers.length} Provider
                        </p>
                      </div>
                      <span className="text-xs font-medium text-teal-700 dark:text-teal-400 shrink-0">
                        {showComponents ? tr(lang, 'Tutup', 'Hide') : tr(lang, 'Rincian', 'Details')}
                      </span>
                    </button>
                    {showComponents && (
                      <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto text-xs">
                        {[
                          { label: 'Activity', items: report.manifest.activities },
                          { label: 'Service', items: report.manifest.services },
                          { label: 'Receiver', items: report.manifest.receivers },
                          { label: 'Provider', items: report.manifest.providers },
                        ].map((group) =>
                          group.items.map((c, idx) => (
                            <div
                              key={`${group.label}-${c.name}-${idx}`}
                              className="px-5 py-2 flex items-center justify-between gap-3"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 w-16 shrink-0">
                                  {group.label}
                                </span>
                                <span className="font-mono text-slate-800 dark:text-slate-200 truncate" title={c.name}>
                                  {c.name}
                                </span>
                              </span>
                              {c.exported !== undefined && (
                                <span className={`text-[11px] font-mono shrink-0 ${c.exported ? 'text-amber-700 dark:text-amber-400' : 'text-slate-400'}`}>
                                  {c.exported ? 'exported' : 'private'}
                                </span>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUB-TAB: FILE EXPLORER & EDITOR */}
          {subTab === 'files' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
                    <button
                      type="button"
                      onClick={() => setExplorerMode('files')}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        explorerMode === 'files'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {tr(lang, 'File', 'Files')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setExplorerMode('folders')}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        explorerMode === 'folders'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {tr(lang, `Folder (${folderSummaries.length})`, `Folders (${folderSummaries.length})`)}
                    </button>
                  </div>

                  <div className="relative flex-1 min-w-[190px] sm:flex-initial">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={fileQuery}
                      onChange={(e) => {
                        setFileQuery(e.target.value);
                        setVisibleLimit(80);
                      }}
                      placeholder={
                        explorerMode === 'folders'
                          ? tr(lang, 'Cari path folder…', 'Search folder path…')
                          : tr(lang, 'Cari path file…', 'Search file path…')
                      }
                      className="w-full sm:w-56 pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  {explorerMode === 'files' && (
                    <>
                      <select
                        value={fileCategory}
                        onChange={(e) => {
                          setFileCategory(e.target.value as 'all' | ApkEntryCategory);
                          setVisibleLimit(80);
                        }}
                        className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-teal-600 cursor-pointer"
                      >
                        <option value="all">{tr(lang, 'Semua Kategori', 'All Categories')}</option>
                        <option value="manifest">Manifest</option>
                        <option value="dex">DEX</option>
                        <option value="native">Native (.so)</option>
                        <option value="resources">Resources</option>
                        <option value="assets">Assets</option>
                        <option value="meta">META-INF</option>
                        <option value="other">{tr(lang, 'Lainnya', 'Other')}</option>
                      </select>
                      <select
                        value={fileSort}
                        onChange={(e) => setFileSort(e.target.value as FileSort)}
                        className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-teal-600 cursor-pointer"
                      >
                        <option value="size_desc">{tr(lang, 'Ukuran Terbesar', 'Largest First')}</option>
                        <option value="size_asc">{tr(lang, 'Ukuran Terkecil', 'Smallest First')}</option>
                        <option value="name_asc">{tr(lang, 'Urut Nama (A–Z)', 'Name (A–Z)')}</option>
                      </select>
                    </>
                  )}
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {explorerMode === 'folders'
                    ? `${folderSummaries.length} ${tr(lang, 'folder', 'folders')}`
                    : `${displayedEntries.length} ${tr(lang, 'entri', 'entries')}`}
                </span>
              </div>

              {explorerMode === 'folders' ? (
                <div className="overflow-x-auto">
                  {folderSummaries.length === 0 ? (
                    <div className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      {tr(lang, 'Tidak ada folder ditemukan.', 'No folders found.')}
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400 font-medium">
                          <th className="py-2.5 pl-5 pr-3">{tr(lang, 'Path Folder', 'Folder Path')}</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">{tr(lang, 'Isi File', 'Files')}</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">{tr(lang, 'Ukuran', 'Size')}</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">{tr(lang, 'Status', 'Status')}</th>
                          <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">{tr(lang, 'Aksi', 'Actions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {folderSummaries.map((folder) => (
                          <tr
                            key={folder.path}
                            className={
                              folder.isAllDeleted
                                ? 'bg-red-50/50 dark:bg-red-950/20'
                                : folder.isNewOnly
                                  ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                                  : folder.hasRenamed
                                    ? 'bg-amber-50/50 dark:bg-amber-950/20'
                                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                            }
                          >
                            <td className="py-2.5 pl-5 pr-3 min-w-[200px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setFileQuery(folder.path);
                                  setFileCategory('all');
                                  setExplorerMode('files');
                                }}
                                className={`inline-flex items-center gap-2 font-mono text-left cursor-pointer hover:underline ${
                                  folder.isAllDeleted
                                    ? 'line-through text-red-700 dark:text-red-400'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                                title={folder.path}
                              >
                                <Folder className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                                <span className="truncate max-w-md">{folder.path}</span>
                              </button>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {folder.fileCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {formatBytes(folder.totalSize)}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {folder.isAllDeleted ? (
                                <span className="text-red-700 dark:text-red-400 font-medium">
                                  {tr(lang, 'Akan dihapus', 'To delete')}
                                </span>
                              ) : folder.isNewOnly ? (
                                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                  {tr(lang, 'Folder baru', 'New folder')}
                                </span>
                              ) : folder.hasRenamed ? (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  {tr(lang, 'Diubah nama', 'Renamed')}
                                </span>
                              ) : folder.deletedOrigCount > 0 ? (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  {tr(lang, `${folder.deletedOrigCount} dihapus`, `${folder.deletedOrigCount} deleted`)}
                                </span>
                              ) : (
                                <span className="text-slate-500 dark:text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFileQuery(folder.path);
                                    setFileCategory('all');
                                    setExplorerMode('files');
                                  }}
                                  title={tr(lang, 'Buka isi folder', 'Open folder')}
                                  className="p-1.5 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                                >
                                  <FolderOpen className="w-3.5 h-3.5" />
                                </button>
                                {!folder.isAllDeleted && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAddTargetPath(folder.path);
                                        setAddModalOpen(true);
                                      }}
                                      title={tr(lang, 'Tambah file ke folder ini', 'Add file to folder')}
                                      className="p-1.5 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                                    >
                                      <FilePlus2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRenameFolderTarget(folder.path);
                                        setRenameFolderInput(folder.path);
                                      }}
                                      title={tr(lang, 'Ubah nama / pindah folder', 'Rename / move folder')}
                                      className="p-1.5 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleToggleDeleteFolder(folder.path, folder.isAllDeleted)}
                                  title={
                                    folder.isAllDeleted
                                      ? tr(lang, 'Pulihkan folder', 'Restore folder')
                                      : tr(lang, 'Hapus folder & seluruh isinya', 'Delete folder & contents')
                                  }
                                  className={`p-1.5 rounded cursor-pointer ${
                                    folder.isAllDeleted
                                      ? 'text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40'
                                      : 'text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                                  }`}
                                >
                                  {folder.isAllDeleted ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400 font-medium">
                          <th className="py-2.5 pl-5 pr-3">{tr(lang, 'Path File', 'File Path')}</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">{tr(lang, 'Ukuran', 'Size')}</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">{tr(lang, 'Status', 'Status')}</th>
                          <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">{tr(lang, 'Aksi', 'Actions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {displayedEntries.slice(0, visibleLimit).map((item) => (
                          <tr
                            key={item.name}
                            className={
                              item.isDeleted
                                ? 'bg-red-50/50 dark:bg-red-950/20'
                                : item.isNew
                                  ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                                  : item.isReplaced || item.isRenamed
                                    ? 'bg-amber-50/50 dark:bg-amber-950/20'
                                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                            }
                          >
                            <td className="py-2.5 pl-5 pr-3 min-w-[220px]">
                              <div
                                className={`font-mono truncate max-w-md flex items-center gap-1.5 ${
                                  item.isDeleted
                                    ? 'line-through text-red-700 dark:text-red-400'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                                title={item.displayName}
                              >
                                {item.isDir && <Folder className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />}
                                <span className="truncate">{item.displayName}</span>
                              </div>
                              {item.isRenamed && (
                                <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate max-w-md">
                                  {tr(lang, 'dari', 'from')} {item.name}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {item.isDir ? '—' : formatBytes(item.uncompressedSize)}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {item.isDeleted ? (
                                <span className="text-red-700 dark:text-red-400 font-medium">
                                  {tr(lang, 'Akan dihapus', 'To delete')}
                                </span>
                              ) : item.isNew ? (
                                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                  {item.isDir
                                    ? tr(lang, 'Folder baru', 'New folder')
                                    : tr(lang, 'File baru', 'New file')}
                                </span>
                              ) : item.isReplaced ? (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  {tr(lang, 'Diubah', 'Modified')}
                                </span>
                              ) : item.isRenamed ? (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  {tr(lang, 'Dipindah', 'Moved')}
                                </span>
                              ) : (
                                <span className="text-slate-500 dark:text-slate-400">
                                  {item.isDir ? 'Folder' : item.method === 0 ? 'Stored' : 'Deflate'}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                              {item.isDir ? (
                                <div className="inline-flex items-center gap-0.5">
                                  {!item.isDeleted && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRenameFolderTarget(item.displayName);
                                        setRenameFolderInput(item.displayName);
                                      }}
                                      title={tr(lang, 'Ubah nama folder', 'Rename folder')}
                                      className="p-1.5 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleDeleteFolder(item.displayName, item.isDeleted)}
                                    title={
                                      item.isDeleted
                                        ? tr(lang, 'Pulihkan folder', 'Restore folder')
                                        : tr(lang, 'Hapus folder', 'Delete folder')
                                    }
                                    className={`p-1.5 rounded cursor-pointer ${
                                      item.isDeleted
                                        ? 'text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40'
                                        : 'text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                                    }`}
                                  >
                                    {item.isDeleted ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-0.5">
                                  {!item.isDeleted && item.isTextExtension && (
                                    <button
                                      type="button"
                                      onClick={() => void handleOpenTextEditor(item.name)}
                                      title={tr(lang, 'Edit sebagai teks', 'Edit as text')}
                                      className="p-1.5 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                                    >
                                      <Code2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {!item.isDeleted && (
                                    <button
                                      type="button"
                                      onClick={() => handleTriggerReplace(item.name)}
                                      title={tr(lang, 'Ganti dengan file lokal', 'Replace with local file')}
                                      className="p-1.5 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                                    >
                                      <Replace className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {!item.isNew && !item.isDeleted && (
                                    <button
                                      type="button"
                                      onClick={() => void handleExtractEntry(item.name)}
                                      title={tr(lang, 'Ekstrak / unduh file', 'Extract / download file')}
                                      className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {item.isReplaced && !item.isNew && (
                                    <button
                                      type="button"
                                      onClick={() => handleUndoReplacement(item.name)}
                                      title={tr(lang, 'Batalkan perubahan', 'Revert change')}
                                      className="p-1.5 text-amber-600 hover:text-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded cursor-pointer"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {item.name !== 'AndroidManifest.xml' && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleDelete(item.name)}
                                      title={
                                        item.isDeleted
                                          ? tr(lang, 'Pulihkan file', 'Restore file')
                                          : tr(lang, 'Hapus file', 'Delete file')
                                      }
                                      className={`p-1.5 rounded cursor-pointer ${
                                        item.isDeleted
                                          ? 'text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40'
                                          : 'text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                                      }`}
                                    >
                                      {item.isDeleted ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {displayedEntries.length > visibleLimit && (
                    <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 text-center">
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((n) => n + 100)}
                        className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                      >
                        {tr(
                          lang,
                          `Tampilkan lebih banyak (${displayedEntries.length - visibleLimit} tersisa)`,
                          `Show more (${displayedEntries.length - visibleLimit} remaining)`
                        )}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* Inline Text Editor Modal */}
      {textEditor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={textEditor.entryName}
        >
          <div
            className="fixed inset-0 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[1px]"
            onClick={() => setTextEditor(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl flex flex-col max-h-[85vh]">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span className="font-mono text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {textEditor.entryName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setTextEditor(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex-1 min-h-0">
              <textarea
                value={textEditor.content}
                onChange={(e) => setTextEditor({ ...textEditor, content: e.target.value })}
                spellCheck={false}
                className="w-full h-[50vh] p-3 font-mono text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-md focus:outline-none focus:border-teal-600 resize-none leading-relaxed"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTextEditor(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer"
              >
                {tr(lang, 'Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleSaveTextEditor}
                disabled={textEditor.content === textEditor.originalContent && !textEditor.isNew}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md cursor-pointer"
              >
                {tr(lang, 'Terapkan Perubahan', 'Apply Changes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add File Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr(lang, 'Tambah File ke APK', 'Add File to APK')}
        >
          <div
            className="fixed inset-0 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[1px]"
            onClick={() => setAddModalOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {tr(lang, 'Tambah File ke APK', 'Add File to APK')}
              </h3>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {tr(lang, 'Path Tujuan di dalam APK', 'Target Path inside APK')}
                </span>
                <input
                  type="text"
                  value={addTargetPath}
                  onChange={(e) => setAddTargetPath(e.target.value)}
                  placeholder="assets/config.json"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-teal-600"
                />
              </label>

              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => setAddMode('text')}
                  className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                    addMode === 'text'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tr(lang, 'Tulis Teks', 'Write Text')}
                </button>
                <button
                  type="button"
                  onClick={() => setAddMode('file')}
                  className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                    addMode === 'file'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tr(lang, 'Pilih dari Perangkat', 'Pick from Device')}
                </button>
              </div>

              {addMode === 'text' ? (
                <textarea
                  value={addTextContent}
                  onChange={(e) => setAddTextContent(e.target.value)}
                  placeholder={tr(lang, 'Isi file teks / JSON…', 'Text / JSON content…')}
                  rows={6}
                  className="w-full p-3 font-mono text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-md focus:outline-none focus:border-teal-600 resize-none"
                />
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => addFileInputRef.current?.click()}
                    className="w-full px-4 py-6 border border-dashed border-slate-300 dark:border-slate-700 rounded-md text-xs text-slate-600 dark:text-slate-300 hover:border-teal-600 cursor-pointer flex flex-col items-center gap-2"
                  >
                    <Upload className="w-5 h-5 text-slate-400" />
                    <span>
                      {addSelectedFile
                        ? `${addSelectedFile.name} (${formatBytes(addSelectedFile.size)})`
                        : tr(lang, 'Klik untuk memilih file lokal', 'Click to select a local file')}
                    </span>
                  </button>
                </div>
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer"
              >
                {tr(lang, 'Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAddFile()}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
              >
                {tr(lang, 'Tambahkan', 'Add File')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Folder Modal */}
      {createFolderOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr(lang, 'Buat Folder Baru', 'Create New Folder')}
        >
          <div
            className="fixed inset-0 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[1px]"
            onClick={() => setCreateFolderOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr(lang, 'Buat Folder Baru', 'Create New Folder')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateFolderOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {tr(lang, 'Path Folder di dalam APK', 'Folder Path inside APK')}
                </span>
                <input
                  type="text"
                  value={newFolderPath}
                  onChange={(e) => setNewFolderPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmCreateFolder();
                  }}
                  placeholder="assets/custom/"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-teal-600"
                />
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {tr(
                  lang,
                  'Contoh: assets/data/, res/raw/, atau custom/config/. Folder otomatis disimpan ke struktur ZIP/APK saat rebuild.',
                  'Example: assets/data/, res/raw/, or custom/config/. The folder is saved into the APK structure on rebuild.'
                )}
              </p>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateFolderOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer"
              >
                {tr(lang, 'Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmCreateFolder}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
              >
                {tr(lang, 'Buat Folder', 'Create Folder')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename / Edit Folder Modal */}
      {renameFolderTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr(lang, 'Ubah Nama Folder', 'Rename Folder')}
        >
          <div
            className="fixed inset-0 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[1px]"
            onClick={() => setRenameFolderTarget(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr(lang, 'Ubah Nama / Pindah Folder', 'Rename / Move Folder')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRenameFolderTarget(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {tr(lang, 'Folder asal:', 'Original folder:')}{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">{renameFolderTarget}</span>
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {tr(lang, 'Path Folder Baru', 'New Folder Path')}
                </span>
                <input
                  type="text"
                  value={renameFolderInput}
                  onChange={(e) => setRenameFolderInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmRenameFolder();
                  }}
                  placeholder="assets/nama-baru/"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-teal-600"
                />
              </label>
              <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-relaxed">
                {tr(
                  lang,
                  'Seluruh file dan subfolder di dalamnya ikut dipindahkan secara otomatis saat Simpan & Sign Ulang.',
                  'All files and subfolders inside will be moved automatically on Save & Re-Sign.'
                )}
              </p>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameFolderTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer"
              >
                {tr(lang, 'Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmRenameFolder}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
              >
                {tr(lang, 'Terapkan', 'Apply')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
