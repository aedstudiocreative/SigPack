export type WorkspaceTab = 'queue' | 'inspector' | 'certificates' | 'output' | 'verify';

export type InfoModalType = 'about' | 'terms' | 'privacy';

export type ThemeMode = 'light' | 'dark';

export type LanguageMode = 'id' | 'en';

export type OutputMode = 'folder' | 'zip' | 'individual';

export type QueueItemStatus = 'pending' | 'processing' | 'signed' | 'error';

export type ExistingSigStatus =
  | 'unknown'
  | 'signed_v1'
  | 'signed_v2'
  | 'signed_v3'
  | 'signed_v1_v2'
  | 'signed_v1_v3'
  | 'signed_v2_v3'
  | 'signed_v1_v2_v3'
  | 'unsigned'
  | 'invalid';

export interface CertMetadata {
  id: string;
  label: string;
  source: 'p12' | 'pem' | 'generated';
  alias?: string;
  isDefault?: boolean;
  subjectCN: string;
  subjectO: string;
  subjectOU: string;
  subjectC: string;
  issuerCN: string;
  serialHex: string;
  notBefore: string;
  notAfter: string;
  keyAlgorithm: string;
  keyBits: number;
  sha256Fingerprint: string;
  sha1Fingerprint: string;
  chainLength: number;
  isExpired: boolean;
  isSelfSigned: boolean;
  originalFileName?: string;
}

export interface SigningOptions {
  enableV1: boolean;
  enableV2: boolean;
  enableV3: boolean;
  enableZipAlign: boolean;
  pageAlignSo: boolean;
  stripExistingSignatures: boolean;
  overwriteExisting: boolean;
  updateTargetSdk: boolean;
  targetSdkVersion: number;
  signatureBaseName: string;
  filenamePattern: string;
  zipFolderName: string;
  zipArchiveName: string;
  outputMode: OutputMode;
  autoSaveToFolder: boolean;
}

export interface ApkInspectionSummary {
  fileName: string;
  fileSize: number;
  totalEntries: number;
  hasAndroidManifest: boolean;
  hasResourcesArsc: boolean;
  dexCount: number;
  abis: string[];
  minSdkVersion?: number;
  targetSdkVersion?: number;
  compileSdkVersion?: number;
  hasV1Signature: boolean;
  v1Valid: boolean | null;
  v1SignatureFiles: string[];
  hasV2Signature: boolean;
  v2Valid: boolean | null;
  v2AlgorithmNames: string[];
  v2Error?: string;
  hasV3Signature: boolean;
  v3Valid: boolean | null;
  v3AlgorithmNames: string[];
  v3MinSdkVersion?: number;
  v3MaxSdkVersion?: number;
  v3Error?: string;
  v1Error?: string;
  isAligned4: boolean;
  unalignedCount: number;
  unalignedSamples: string[];
  signerCerts: Array<{
    scheme: 'v1' | 'v2' | 'v3';
    subjectCN: string;
    subjectOU: string;
    subjectO: string;
    subjectC: string;
    issuerCN: string;
    serialHex: string;
    notBefore: string;
    notAfter: string;
    sha256Fingerprint: string;
    sha1Fingerprint: string;
    keyBits: number;
    isExpired: boolean;
  }>;
  entriesPreview: Array<{
    name: string;
    method: number;
    compressedSize: number;
    uncompressedSize: number;
    aligned4: boolean;
  }>;
}

export interface ApkQueueItem {
  id: string;
  file: File;
  fileName: string;
  relativePath?: string;
  fileSize: number;
  addedAt: number;
  status: QueueItemStatus;
  progress: number;
  stageLabel?: string;
  existingSigStatus: ExistingSigStatus;
  outputFileName?: string;
  outputSize?: number;
  signedBlob?: Blob;
  savedToFolder?: boolean;
  savedPath?: string;
  signedWithCertLabel?: string;
  signedSchemes?: ('v1' | 'v2' | 'v3')[];
  alignedAfterSign?: boolean;
  durationMs?: number;
  errorMessage?: string;
  entryCount?: number;
  hasManifest?: boolean;
  dexCount?: number;
}

export interface SigningHistoryEntry {
  id: string;
  fileName: string;
  outputFileName: string;
  certLabel: string;
  certFingerprint: string;
  schemes: ('v1' | 'v2' | 'v3')[];
  outputMode: OutputMode;
  destinationLabel: string;
  outputSize: number;
  durationMs: number;
  signedAt: number;
}

/**
 * Minimal File System Access API types (not included in all TS DOM libs).
 */
export interface DirHandleLike {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirHandleLike>;
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
}

export interface FileHandleLike {
  name: string;
  createWritable(): Promise<WritableStreamLike>;
}

export interface WritableStreamLike {
  write(data: Blob | BufferSource | string): Promise<void>;
  close(): Promise<void>;
}
