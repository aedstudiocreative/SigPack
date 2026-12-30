import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ActiveSigningMaterial,
  activatePkcs12Option,
  convertFileToSingleLineBase64,
  DEFAULT_AED_CERT_DN,
  exportMaterialToPemFiles,
  exportMaterialToPkcs12Base64,
  exportMaterialToPkcs12Blob,
  generateSelfSignedCertificate,
  inspectPkcs12Aliases,
  parsePemPair,
  Pkcs12AliasOption,
} from '../lib/certManager';
import { formatBytes, formatDateID } from '../lib/format';
import { triggerBlobDownload } from '../lib/storage';

interface CertificatesViewProps {
  certificates: ActiveSigningMaterial[];
  activeCertId: string | null;
  onAddAndActivateCert: (material: ActiveSigningMaterial) => void;
  onSelectCert: (id: string) => void;
  onRemoveCert: (id: string) => void;
  onRegenerateDefaultCert: () => Promise<void>;
}

type CertMode = 'p12' | 'pem' | 'generate' | 'base64';

interface GeneratedBase64Result {
  sourceLabel: string;
  fileBaseName: string;
  base64: string;
  bytesLength: number;
  p12Blob: Blob | null;
  alias?: string;
  password?: string;
  subjectDN?: string;
}

export const CertificatesView: React.FC<CertificatesViewProps> = ({
  certificates,
  activeCertId,
  onAddAndActivateCert,
  onSelectCert,
  onRemoveCert,
  onRegenerateDefaultCert,
}) => {
  const [mode, setMode] = useState<CertMode>('p12');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // PKCS#12 state
  const p12InputRef = useRef<HTMLInputElement | null>(null);
  const [p12File, setP12File] = useState<File | null>(null);
  const [p12Password, setP12Password] = useState('');
  const [showP12Pass, setShowP12Pass] = useState(false);
  const [p12Aliases, setP12Aliases] = useState<Pkcs12AliasOption[]>([]);
  const [selectedAliasIdx, setSelectedAliasIdx] = useState(0);
  const [isLoadingP12, setIsLoadingP12] = useState(false);

  // PEM state
  const certPemInputRef = useRef<HTMLInputElement | null>(null);
  const keyPemInputRef = useRef<HTMLInputElement | null>(null);
  const [certPemText, setCertPemText] = useState('');
  const [keyPemText, setKeyPemText] = useState('');
  const [pemCertFileName, setPemCertFileName] = useState('');
  const [pemKeyFileName, setPemKeyFileName] = useState('');
  const [pemKeyPassword, setPemKeyPassword] = useState('');
  const [pemLabel, setPemLabel] = useState('');

  // Generate state (pre-filled with default studio identity)
  const [genCN, setGenCN] = useState(DEFAULT_AED_CERT_DN.commonName);
  const [genO, setGenO] = useState(DEFAULT_AED_CERT_DN.organization);
  const [genOU, setGenOU] = useState(DEFAULT_AED_CERT_DN.organizationalUnit);
  const [genL, setGenL] = useState('');
  const [genST, setGenST] = useState('');
  const [genC, setGenC] = useState(DEFAULT_AED_CERT_DN.country);
  const [genYears, setGenYears] = useState(25);
  const [genBits, setGenBits] = useState<2048 | 3072 | 4096>(2048);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isResettingDefault, setIsResettingDefault] = useState(false);

  // Export .p12 inline state
  const [exportPass, setExportPass] = useState('');
  const [showExportPanel, setShowExportPanel] = useState(false);

  // Keystore Base64 generator state
  const b64FileInputRef = useRef<HTMLInputElement | null>(null);
  const [b64Alias, setB64Alias] = useState(DEFAULT_AED_CERT_DN.alias);
  const [b64Pass, setB64Pass] = useState('');
  const [showB64Pass, setShowB64Pass] = useState(false);
  const [b64CN, setB64CN] = useState(DEFAULT_AED_CERT_DN.commonName);
  const [b64OU, setB64OU] = useState(DEFAULT_AED_CERT_DN.organizationalUnit);
  const [b64O, setB64O] = useState(DEFAULT_AED_CERT_DN.organization);
  const [b64C, setB64C] = useState(DEFAULT_AED_CERT_DN.country);
  const [b64Years, setB64Years] = useState(25);
  const [b64Bits, setB64Bits] = useState<2048 | 3072 | 4096>(2048);
  const [isGeneratingB64, setIsGeneratingB64] = useState(false);
  const [isConvertingB64File, setIsConvertingB64File] = useState(false);
  const [b64Result, setB64Result] = useState<GeneratedBase64Result | null>(null);
  const [b64ActivateGenerated, setB64ActivateGenerated] = useState(true);

  const activeMaterial = certificates.find((c) => c.metadata.id === activeCertId) ?? null;

  const copyText = (text: string, fieldId: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedField(fieldId);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const resetMessages = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleP12Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!p12File) {
      setErrorMsg('Pilih file keystore (.p12 atau .pfx) terlebih dahulu.');
      return;
    }
    setIsLoadingP12(true);
    try {
      const ab = await p12File.arrayBuffer();
      const options = inspectPkcs12Aliases(new Uint8Array(ab), p12Password);
      if (options.length === 1) {
        const material = activatePkcs12Option(options[0], p12File.name);
        onAddAndActivateCert(material);
        setSuccessMsg(`Sertifikat "${material.metadata.label}" berhasil dimuat dan diaktifkan.`);
        setP12Aliases([]);
        setP12Password('');
      } else {
        setP12Aliases(options);
        setSelectedAliasIdx(0);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file keystore.');
    } finally {
      setIsLoadingP12(false);
    }
  };

  const handleConfirmAlias = () => {
    if (!p12File || !p12Aliases[selectedAliasIdx]) return;
    resetMessages();
    const material = activatePkcs12Option(p12Aliases[selectedAliasIdx], p12File.name);
    onAddAndActivateCert(material);
    setSuccessMsg(`Alias "${material.metadata.alias}" berhasil diaktifkan.`);
    setP12Aliases([]);
    setP12Password('');
  };

  const handlePemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!certPemText.trim() || !keyPemText.trim()) {
      setErrorMsg('Isi atau unggah file sertifikat (.pem/.crt) sekaligus private key (.key).');
      return;
    }
    try {
      const material = parsePemPair(
        certPemText,
        keyPemText,
        pemKeyPassword || undefined,
        pemLabel || undefined,
        pemCertFileName || undefined
      );
      onAddAndActivateCert(material);
      setSuccessMsg(`Sertifikat "${material.metadata.label}" berhasil diverifikasi dan diaktifkan.`);
      setPemKeyPassword('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses pasangan PEM.');
    }
  };

  const handleGenerateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!genCN.trim()) {
      setErrorMsg('Nama Umum (CN) wajib diisi.');
      return;
    }
    setIsGenerating(true);
    try {
      const material = await generateSelfSignedCertificate({
        commonName: genCN,
        organization: genO,
        organizationalUnit: genOU,
        locality: genL,
        state: genST,
        country: genC,
        validityYears: genYears,
        keyBits: genBits,
        label: genCN,
      });
      onAddAndActivateCert(material);
      setSuccessMsg(
        `Sertifikat RSA ${genBits}-bit "${material.metadata.label}" berhasil dibuat dan diaktifkan. Simpan salinannya sebagai .p12 agar dapat dipakai lagi nanti.`
      );
      setShowExportPanel(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat sertifikat baru.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleExportP12 = async () => {
    if (!activeMaterial) return;
    if (exportPass.length < 4) {
      setErrorMsg('Masukkan kata sandi minimal 4 karakter untuk melindungi file .p12.');
      return;
    }
    resetMessages();
    try {
      const blob = exportMaterialToPkcs12Blob(
        activeMaterial,
        exportPass,
        activeMaterial.metadata.alias
      );
      const safeName = (activeMaterial.metadata.alias || 'sertifikat').replace(/[^a-zA-Z0-9_-]/g, '-');
      const res = await triggerBlobDownload(blob, `${safeName}.p12`, 'SigPack');
      setSuccessMsg(
        res.isNative && res.savedPath
          ? `File tersimpan di ${res.savedPath}`
          : `File ${safeName}.p12 berhasil diunduh.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengekspor file .p12.');
    }
  };

  const handleExportPem = async () => {
    if (!activeMaterial) return;
    resetMessages();
    try {
      const { certPem, keyPem } = exportMaterialToPemFiles(activeMaterial);
      const safeName = (activeMaterial.metadata.alias || 'sertifikat').replace(/[^a-zA-Z0-9_-]/g, '-');
      const certRes = await triggerBlobDownload(
        new Blob([certPem], { type: 'application/x-pem-file' }),
        `${safeName}.crt.pem`,
        'SigPack'
      );
      const keyRes = await triggerBlobDownload(
        new Blob([keyPem], { type: 'application/x-pem-file' }),
        `${safeName}.key.pem`,
        'SigPack'
      );
      setSuccessMsg(
        certRes.isNative && certRes.savedPath && keyRes.savedPath
          ? `Tersimpan di ${certRes.savedPath} dan ${keyRes.savedPath}`
          : `File ${safeName}.crt.pem dan ${safeName}.key.pem berhasil diunduh.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengekspor file PEM.');
    }
  };

  const handleExportKeystoreBase64Txt = async () => {
    if (!activeMaterial) return;
    if (exportPass.length < 4) {
      setErrorMsg('Masukkan kata sandi minimal 4 karakter untuk mengekspor KEYSTORE_BASE64.txt.');
      return;
    }
    resetMessages();
    try {
      const exported = exportMaterialToPkcs12Base64(
        activeMaterial,
        exportPass,
        activeMaterial.metadata.alias
      );
      const txtBlob = new Blob([exported.base64], { type: 'text/plain;charset=utf-8' });
      const res = await triggerBlobDownload(txtBlob, 'KEYSTORE_BASE64.txt', 'SigPack');
      const dn = [
        activeMaterial.metadata.subjectCN ? `CN=${activeMaterial.metadata.subjectCN}` : '',
        activeMaterial.metadata.subjectOU ? `OU=${activeMaterial.metadata.subjectOU}` : '',
        activeMaterial.metadata.subjectO ? `O=${activeMaterial.metadata.subjectO}` : '',
        activeMaterial.metadata.subjectC ? `C=${activeMaterial.metadata.subjectC}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      setB64Result({
        sourceLabel: `Sertifikat aktif: ${activeMaterial.metadata.label}`,
        fileBaseName: (exported.alias || 'keystore').replace(/[^a-zA-Z0-9_-]/g, '-') || 'keystore',
        base64: exported.base64,
        bytesLength: exported.bytesLength,
        p12Blob: exported.blob,
        alias: exported.alias,
        password: exportPass,
        subjectDN: dn || undefined,
      });
      setSuccessMsg(
        res.isNative && res.savedPath
          ? `KEYSTORE_BASE64.txt tersimpan di ${res.savedPath}`
          : 'File KEYSTORE_BASE64.txt berhasil diunduh (satu baris murni siap tempel ke GitHub Secrets).'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat KEYSTORE_BASE64.txt.');
    }
  };

  const handleGenerateKeystoreBase64 = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const aliasClean = b64Alias.trim() || DEFAULT_AED_CERT_DN.alias;
    if (b64Pass.length < 4) {
      setErrorMsg('Kata sandi keystore minimal 4 karakter.');
      return;
    }
    if (!b64CN.trim()) {
      setErrorMsg('Nama Umum (CN) wajib diisi.');
      return;
    }
    setIsGeneratingB64(true);
    try {
      const material = await generateSelfSignedCertificate({
        commonName: b64CN,
        organizationalUnit: b64OU,
        organization: b64O,
        locality: '',
        state: '',
        country: b64C,
        validityYears: b64Years,
        keyBits: b64Bits,
        label: b64CN,
        alias: aliasClean,
      });
      const exported = exportMaterialToPkcs12Base64(material, b64Pass, aliasClean);
      if (b64ActivateGenerated) {
        onAddAndActivateCert(material);
      }
      const dn = [
        material.metadata.subjectCN ? `CN=${material.metadata.subjectCN}` : '',
        material.metadata.subjectOU ? `OU=${material.metadata.subjectOU}` : '',
        material.metadata.subjectO ? `O=${material.metadata.subjectO}` : '',
        material.metadata.subjectC ? `C=${material.metadata.subjectC}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      setB64Result({
        sourceLabel: `Keystore baru (RSA ${b64Bits}-bit)`,
        fileBaseName: aliasClean.replace(/[^a-zA-Z0-9_-]/g, '-') || 'keystore',
        base64: exported.base64,
        bytesLength: exported.bytesLength,
        p12Blob: exported.blob,
        alias: exported.alias,
        password: b64Pass,
        subjectDN: dn || undefined,
      });
      setSuccessMsg(
        `Keystore PKCS#12 "${exported.alias}.p12" dan KEYSTORE_BASE64.txt berhasil dibuat secara lokal. Unduh keduanya dan simpan di tempat aman.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat keystore Base64.');
    } finally {
      setIsGeneratingB64(false);
    }
  };

  const handleConvertActiveToBase64 = () => {
    if (!activeMaterial) {
      setErrorMsg('Belum ada sertifikat aktif untuk dikonversi.');
      return;
    }
    resetMessages();
    if (b64Pass.length < 4) {
      setErrorMsg('Isi kata sandi keystore (minimal 4 karakter) untuk melindungi sertifikat aktif.');
      return;
    }
    try {
      const aliasToUse = b64Alias.trim() || activeMaterial.metadata.alias || DEFAULT_AED_CERT_DN.alias;
      const exported = exportMaterialToPkcs12Base64(activeMaterial, b64Pass, aliasToUse);
      const dn = [
        activeMaterial.metadata.subjectCN ? `CN=${activeMaterial.metadata.subjectCN}` : '',
        activeMaterial.metadata.subjectOU ? `OU=${activeMaterial.metadata.subjectOU}` : '',
        activeMaterial.metadata.subjectO ? `O=${activeMaterial.metadata.subjectO}` : '',
        activeMaterial.metadata.subjectC ? `C=${activeMaterial.metadata.subjectC}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      setB64Result({
        sourceLabel: `Sertifikat aktif: ${activeMaterial.metadata.label}`,
        fileBaseName: aliasToUse.replace(/[^a-zA-Z0-9_-]/g, '-') || 'keystore',
        base64: exported.base64,
        bytesLength: exported.bytesLength,
        p12Blob: exported.blob,
        alias: exported.alias,
        password: b64Pass,
        subjectDN: dn || undefined,
      });
      setSuccessMsg('Sertifikat aktif berhasil dikonversi menjadi KEYSTORE_BASE64 satu baris.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengonversi sertifikat aktif.');
    }
  };

  const handleConvertFileToBase64 = async (file: File) => {
    resetMessages();
    setIsConvertingB64File(true);
    try {
      const { base64, bytesLength } = await convertFileToSingleLineBase64(file);
      const baseName = file.name.replace(/\.(p12|pfx|jks|bks|keystore)$/i, '').replace(/[^a-zA-Z0-9_-]/g, '-') || 'keystore';
      setB64Result({
        sourceLabel: `File: ${file.name}`,
        fileBaseName: baseName,
        base64,
        bytesLength,
        p12Blob: null,
        alias: b64Alias.trim() || undefined,
        password: b64Pass || undefined,
      });
      setSuccessMsg(`File "${file.name}" berhasil dikonversi ke KEYSTORE_BASE64 satu baris (${formatBytes(bytesLength)}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file keystore.');
    } finally {
      setIsConvertingB64File(false);
    }
  };

  const handleDownloadB64Txt = async () => {
    if (!b64Result) return;
    resetMessages();
    const blob = new Blob([b64Result.base64], { type: 'text/plain;charset=utf-8' });
    const res = await triggerBlobDownload(blob, 'KEYSTORE_BASE64.txt', 'SigPack');
    setSuccessMsg(
      res.isNative && res.savedPath
        ? `KEYSTORE_BASE64.txt tersimpan di ${res.savedPath}`
        : 'File KEYSTORE_BASE64.txt berhasil diunduh.'
    );
  };

  const handleDownloadB64P12 = async () => {
    if (!b64Result?.p12Blob) return;
    resetMessages();
    const fileName = `${b64Result.fileBaseName}.p12`;
    const res = await triggerBlobDownload(b64Result.p12Blob, fileName, 'SigPack');
    setSuccessMsg(
      res.isNative && res.savedPath
        ? `File tersimpan di ${res.savedPath}`
        : `File ${fileName} berhasil diunduh.`
    );
  };

  const handleDownloadSecretsGuide = async () => {
    if (!b64Result) return;
    resetMessages();
    const lines = [
      '=== Panduan GitHub Actions Secrets — SigPack | Aed Studio Creative ===',
      'Tambahkan nilai berikut di repositori GitHub Anda:',
      'Settings -> Secrets and variables -> Actions -> New repository secret',
      '',
      `Sumber: ${b64Result.sourceLabel}`,
      ...(b64Result.subjectDN ? [`Subject DN: ${b64Result.subjectDN}`] : []),
      `Ukuran Keystore: ${b64Result.bytesLength} byte`,
      `Panjang Base64: ${b64Result.base64.length} karakter (1 baris)`,
      '',
      '1. KEYSTORE_BASE64',
      b64Result.base64,
      '',
      '2. KEYSTORE_PASSWORD',
      b64Result.password || '(isi sesuai kata sandi keystore Anda)',
      '',
      '3. KEY_ALIAS',
      b64Result.alias || '(isi sesuai alias kunci di keystore Anda)',
      '',
      '4. KEY_PASSWORD',
      b64Result.password || '(sama dengan KEYSTORE_PASSWORD untuk file .p12)',
      '',
      'PERINGATAN KEAMANAN:',
      '- Jangan commit file ini, KEYSTORE_BASE64.txt, atau file .p12 ke repositori publik.',
      '- Untuk secret KEYSTORE_BASE64, lebih aman salin isi dari file KEYSTORE_BASE64.txt (hanya 1 baris Base64 murni).',
      '',
      'Dibuat oleh: SigPack | Aed Studio Creative',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const res = await triggerBlobDownload(blob, 'KEYSTORE_SECRETS.txt', 'SigPack');
    setSuccessMsg(
      res.isNative && res.savedPath
        ? `KEYSTORE_SECRETS.txt tersimpan di ${res.savedPath}`
        : 'File ringkasan KEYSTORE_SECRETS.txt berhasil diunduh.'
    );
  };

  const handleResetDefault = async () => {
    resetMessages();
    setIsResettingDefault(true);
    try {
      await onRegenerateDefaultCert();
      setSuccessMsg('Sertifikat default AED.RSA berhasil dibuat ulang dengan identitas CN=AED STUDIO CREATIVE, OU=MALANGBONG, O=GARUT, C=ID.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat ulang sertifikat default.');
    } finally {
      setIsResettingDefault(false);
    }
  };

  const readTextFile = async (
    file: File,
    setter: (v: string) => void,
    nameSetter: (v: string) => void
  ) => {
    const text = await file.text();
    setter(text);
    nameSetter(file.name);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-4 text-xs text-slate-600 dark:text-slate-300">
        <Lock className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <span className="font-semibold text-slate-900 dark:text-slate-100">Keamanan lokal:</span>{' '}
          Sertifikat default <span className="font-mono">AED.RSA</span> (CN=AED STUDIO CREATIVE, OU=MALANGBONG, O=GARUT, C=ID) aktif otomatis dan disimpan lokal di browser. Sertifikat kustom yang Anda impor hanya berada di memori saat sesi terbuka.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Import / Generate */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Tambahkan Sertifikat Kustom
            </h2>
            <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md self-start">
              {(
                [
                  { id: 'p12', label: 'Keystore .p12' },
                  { id: 'pem', label: 'PEM / Key' },
                  { id: 'generate', label: 'Buat Baru' },
                  { id: 'base64', label: 'Base64' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setMode(tab.id);
                    resetMessages();
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mode === tab.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 space-y-4">
            {errorMsg && (
              <div className="flex items-start gap-2 text-xs text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md px-3.5 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 text-red-700 dark:text-red-400 mt-0.5" />
                <div className="leading-relaxed">{errorMsg}</div>
              </div>
            )}
            {successMsg && (
              <div className="flex items-start gap-2 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-md px-3.5 py-2.5">
                <Check className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400 mt-0.5" />
                <div className="leading-relaxed">{successMsg}</div>
              </div>
            )}

            {mode === 'p12' && (
              <form onSubmit={handleP12Submit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    File Keystore (.p12 / .pfx)
                  </label>
                  <input
                    ref={p12InputRef}
                    type="file"
                    accept=".p12,.pfx,.jks,.bks"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setP12File(f);
                        setP12Aliases([]);
                        resetMessages();
                      }
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => p12InputRef.current?.click()}
                    className="w-full border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-600 rounded-md px-4 py-5 text-left transition-colors bg-slate-50/60 dark:bg-slate-800/40 hover:bg-teal-50/40 dark:hover:bg-teal-950/30 cursor-pointer flex items-center gap-3"
                  >
                    <Upload className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {p12File ? p12File.name : 'Klik untuk memilih file .p12 atau .pfx'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Standar PKCS#12 (format keystore resmi Android Studio &amp; keytool)
                      </p>
                    </div>
                  </button>
                </div>

                <div>
                  <label htmlFor="p12-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Kata Sandi Keystore
                  </label>
                  <div className="relative">
                    <input
                      id="p12-pass"
                      type={showP12Pass ? 'text' : 'password'}
                      value={p12Password}
                      onChange={(e) => setP12Password(e.target.value)}
                      placeholder="Masukkan kata sandi keystore"
                      autoComplete="off"
                      className="w-full px-3 py-2 pr-10 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowP12Pass((s) => !s)}
                      aria-label={showP12Pass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showP12Pass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {p12Aliases.length > 1 && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Pilih Alias Kunci ({p12Aliases.length} ditemukan)
                    </p>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-md">
                      {p12Aliases.map((opt, idx) => (
                        <label
                          key={`${opt.alias}-${idx}`}
                          className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                        >
                          <input
                            type="radio"
                            name="p12-alias"
                            checked={selectedAliasIdx === idx}
                            onChange={() => setSelectedAliasIdx(idx)}
                            className="accent-teal-700"
                          />
                          <div className="min-w-0 text-xs">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{opt.alias}</div>
                            <div className="text-slate-500 dark:text-slate-400 font-mono truncate">
                              CN={opt.subjectCN} · {opt.sha256Fingerprint.slice(0, 23)}…
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleConfirmAlias}
                      className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer"
                    >
                      Gunakan Alias Ini
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between gap-4 pt-1">
                  <button
                    type="submit"
                    disabled={isLoadingP12}
                    className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {isLoadingP12 ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileKey2 className="w-3.5 h-3.5" />
                    )}
                    Muat &amp; Aktifkan Keystore
                  </button>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                  <p className="font-medium text-slate-700 dark:text-slate-300">Masih memakai file .jks lama?</p>
                  <p>Konversi ke PKCS#12 (.p12) menggunakan perintah berikut:</p>
                  <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-md px-3 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                    <span className="truncate">
                      keytool -importkeystore -srckeystore app.jks -destkeystore app.p12 -deststoretype PKCS12
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          'keytool -importkeystore -srckeystore app.jks -destkeystore app.p12 -deststoretype PKCS12',
                          'jks-cmd'
                        )
                      }
                      className="text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 shrink-0 cursor-pointer"
                      aria-label="Salin perintah konversi"
                    >
                      {copiedField === 'jks-cmd' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {mode === 'pem' && (
              <form onSubmit={handlePemSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Label Sertifikat (Opsional)
                    </label>
                    <input
                      type="text"
                      value={pemLabel}
                      onChange={(e) => setPemLabel(e.target.value)}
                      placeholder="Mis. Sertifikat Produksi"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Kata Sandi Private Key (Opsional)
                    </label>
                    <input
                      type="password"
                      value={pemKeyPassword}
                      onChange={(e) => setPemKeyPassword(e.target.value)}
                      placeholder="Kosongkan jika tidak terenkripsi"
                      autoComplete="off"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Sertifikat X.509 (.pem / .crt)
                    </label>
                    <input
                      ref={certPemInputRef}
                      type="file"
                      accept=".pem,.crt,.cer"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) readTextFile(f, setCertPemText, setPemCertFileName);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => certPemInputRef.current?.click()}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      {pemCertFileName ? `File: ${pemCertFileName}` : 'Unggah File .pem / .crt'}
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={certPemText}
                    onChange={(e) => setCertPemText(e.target.value)}
                    placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Private Key RSA (.key / .pem)
                    </label>
                    <input
                      ref={keyPemInputRef}
                      type="file"
                      accept=".key,.pem"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) readTextFile(f, setKeyPemText, setPemKeyFileName);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => keyPemInputRef.current?.click()}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      {pemKeyFileName ? `File: ${pemKeyFileName}` : 'Unggah File .key'}
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={keyPemText}
                    onChange={(e) => setKeyPemText(e.target.value)}
                    placeholder="-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY-----"
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Validasi &amp; Aktifkan
                </button>
              </form>
            )}

            {mode === 'generate' && (
              <form onSubmit={handleGenerateSubmit} className="space-y-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Buat sertifikat RSA self-signed baru langsung di browser dan simpan salinannya dalam format .p12 atau .pem/.key.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Nama Umum / Common Name (CN) *
                    </label>
                    <input
                      type="text"
                      required
                      value={genCN}
                      onChange={(e) => setGenCN(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Organisasi (O)
                    </label>
                    <input
                      type="text"
                      value={genO}
                      onChange={(e) => setGenO(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Unit Organisasi (OU)
                    </label>
                    <input
                      type="text"
                      value={genOU}
                      onChange={(e) => setGenOU(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Kota (L)
                    </label>
                    <input
                      type="text"
                      value={genL}
                      onChange={(e) => setGenL(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Provinsi (ST)
                    </label>
                    <input
                      type="text"
                      value={genST}
                      onChange={(e) => setGenST(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Kode Negara (C)
                    </label>
                    <input
                      type="text"
                      maxLength={2}
                      value={genC}
                      onChange={(e) => setGenC(e.target.value.toUpperCase())}
                      placeholder="ID"
                      className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Masa Berlaku (Tahun)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={genYears}
                      onChange={(e) => setGenYears(Number(e.target.value) || 25)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Kekuatan Kunci RSA
                  </label>
                  <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
                    {([2048, 3072, 4096] as const).map((bits) => (
                      <button
                        key={bits}
                        type="button"
                        onClick={() => setGenBits(bits)}
                        className={`px-3.5 py-1.5 text-xs font-mono tabular-nums font-medium rounded transition-colors cursor-pointer ${
                          genBits === bits
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {bits}-bit
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isGenerating}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {isGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  {isGenerating ? 'Membuat Kunci RSA…' : 'Buat Sertifikat Baru'}
                </button>
              </form>
            )}

            {mode === 'base64' && (
              <div className="space-y-5">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Buat keystore <span className="font-mono">.p12</span> baru sekaligus file{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-200">KEYSTORE_BASE64.txt</span>{' '}
                  (satu baris Base64 murni) untuk kebutuhan{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">GitHub Actions Secrets</span>.
                </p>

                <form onSubmit={handleGenerateKeystoreBase64} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="b64-alias" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Alias Kunci (KEY_ALIAS) *
                      </label>
                      <input
                        id="b64-alias"
                        type="text"
                        required
                        value={b64Alias}
                        onChange={(e) => setB64Alias(e.target.value)}
                        placeholder="AED"
                        className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="b64-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Kata Sandi Keystore *
                      </label>
                      <div className="relative">
                        <input
                          id="b64-pass"
                          type={showB64Pass ? 'text' : 'password'}
                          value={b64Pass}
                          onChange={(e) => setB64Pass(e.target.value)}
                          placeholder="Min. 4 karakter"
                          autoComplete="new-password"
                          className="w-full px-3 py-2 pr-10 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowB64Pass((s) => !s)}
                          aria-label={showB64Pass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          {showB64Pass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Nama Umum / Common Name (CN) *
                      </label>
                      <input
                        type="text"
                        required
                        value={b64CN}
                        onChange={(e) => setB64CN(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Unit Organisasi (OU)
                      </label>
                      <input
                        type="text"
                        value={b64OU}
                        onChange={(e) => setB64OU(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Organisasi (O)
                      </label>
                      <input
                        type="text"
                        value={b64O}
                        onChange={(e) => setB64O(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Kode Negara (C)
                      </label>
                      <input
                        type="text"
                        maxLength={2}
                        value={b64C}
                        onChange={(e) => setB64C(e.target.value.toUpperCase())}
                        placeholder="ID"
                        className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Masa Berlaku (Tahun)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={b64Years}
                        onChange={(e) => setB64Years(Number(e.target.value) || 25)}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Kekuatan Kunci RSA
                      </label>
                      <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
                        {([2048, 3072, 4096] as const).map((bits) => (
                          <button
                            key={bits}
                            type="button"
                            onClick={() => setB64Bits(bits)}
                            className={`px-3 py-1.5 text-xs font-mono tabular-nums font-medium rounded transition-colors cursor-pointer ${
                              b64Bits === bits
                                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {bits}-bit
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none sm:pt-5">
                      <input
                        type="checkbox"
                        checked={b64ActivateGenerated}
                        onChange={(e) => setB64ActivateGenerated(e.target.checked)}
                        className="accent-teal-700 rounded"
                      />
                      Aktifkan di aplikasi setelah dibuat
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={isGeneratingB64}
                      className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      {isGeneratingB64 ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileText className="w-3.5 h-3.5" />
                      )}
                      {isGeneratingB64 ? 'Membuat Keystore…' : 'Generate KEYSTORE_BASE64.txt'}
                    </button>

                    {activeMaterial && (
                      <button
                        type="button"
                        onClick={handleConvertActiveToBase64}
                        className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Pakai Sertifikat Aktif
                      </button>
                    )}
                  </div>
                </form>

                {/* Convert existing keystore file */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Atau konversi file keystore yang sudah ada (.p12 / .pfx / .jks)
                  </p>
                  <input
                    ref={b64FileInputRef}
                    type="file"
                    accept=".p12,.pfx,.jks,.bks,.keystore"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleConvertFileToBase64(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={isConvertingB64File}
                    onClick={() => b64FileInputRef.current?.click()}
                    className="w-full border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-600 rounded-md px-4 py-3.5 text-left transition-colors bg-slate-50/60 dark:bg-slate-800/40 hover:bg-teal-50/40 dark:hover:bg-teal-950/30 cursor-pointer flex items-center gap-3 disabled:opacity-60"
                  >
                    {isConvertingB64File ? (
                      <Loader2 className="w-4 h-4 text-teal-700 dark:text-teal-400 animate-spin shrink-0" />
                    ) : (
                      <Upload className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        Pilih file keystore untuk di-encode ke KEYSTORE_BASE64.txt
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Diproses lokal di perangkat tanpa diunggah ke server
                      </p>
                    </div>
                  </button>
                </div>

                {/* Result panel */}
                {b64Result && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Hasil KEYSTORE_BASE64
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                          {b64Result.sourceLabel} · {formatBytes(b64Result.bytesLength)} · {b64Result.base64.length} kar.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(b64Result.base64, 'b64-value')}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded inline-flex items-center gap-1 self-start sm:self-auto cursor-pointer"
                      >
                        {copiedField === 'b64-value' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                            <span className="text-emerald-700 dark:text-emerald-400">Tersalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Salin Base64</span>
                          </>
                        )}
                      </button>
                    </div>

                    <textarea
                      readOnly
                      rows={4}
                      value={b64Result.base64}
                      aria-label="Isi KEYSTORE_BASE64 satu baris"
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full px-3 py-2 text-[11px] font-mono break-all bg-slate-50 dark:bg-slate-950/60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDownloadB64Txt()}
                        className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Unduh KEYSTORE_BASE64.txt
                      </button>
                      {b64Result.p12Blob && (
                        <button
                          type="button"
                          onClick={() => void handleDownloadB64P12()}
                          className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <FileKey2 className="w-3.5 h-3.5" />
                          Unduh {b64Result.fileBaseName}.p12
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDownloadSecretsGuide()}
                        className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Unduh KEYSTORE_SECRETS.txt
                      </button>
                    </div>

                    <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {[
                        { id: 'secret-alias', name: 'KEY_ALIAS', value: b64Result.alias || '(sesuai keystore Anda)' },
                        { id: 'secret-pass', name: 'KEYSTORE_PASSWORD', value: b64Result.password || '(sesuai kata sandi Anda)', secret: Boolean(b64Result.password) },
                        { id: 'secret-kpass', name: 'KEY_PASSWORD', value: b64Result.password || '(sama dengan KEYSTORE_PASSWORD)', secret: Boolean(b64Result.password) },
                      ].map((row) => (
                        <div key={row.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                              {row.name}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {row.secret ? '••••••••' : row.value}
                            </div>
                          </div>
                          {((row.id === 'secret-alias' && b64Result.alias) || (row.id !== 'secret-alias' && b64Result.password)) && (
                            <button
                              type="button"
                              onClick={() => copyText(row.value, row.id)}
                              className="text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              {copiedField === row.id ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                                  <span className="text-emerald-700 dark:text-emerald-400">Disalin</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Salin</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Jangan unggah file <span className="font-mono">.p12</span> atau{' '}
                      <span className="font-mono">KEYSTORE_BASE64.txt</span> ke repositori GitHub publik.
                      Tempel nilainya hanya di{' '}
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Settings → Secrets and variables → Actions
                      </span>.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Active Certificate Detail + List */}
        <div className="xl:col-span-5 space-y-5">
          {activeMaterial ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                    Sertifikat Aktif
                  </p>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeMaterial.metadata.label}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowExportPanel((v) => !v)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Ekspor
                </button>
              </div>

              {showExportPanel && (
                <div className="px-5 py-4 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Simpan salinan sertifikat ke komputer Anda
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="password"
                      value={exportPass}
                      onChange={(e) => setExportPass(e.target.value)}
                      placeholder="Kata sandi .p12 (min. 4 karakter)"
                      autoComplete="new-password"
                      className="flex-1 px-3 py-1.5 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleExportP12}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      Unduh .p12
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleExportKeystoreBase64Txt()}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      Unduh KEYSTORE_BASE64.txt
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={handleExportPem}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      Unduh pasangan .crt.pem + .key.pem (tanpa kata sandi)
                    </button>
                  </div>
                </div>
              )}

              <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                <div className="px-5 py-3 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">Nama File v1</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-mono text-right">
                    META-INF/{(activeMaterial.metadata.alias || 'AED').toUpperCase()}.RSA
                  </dd>
                </div>
                <div className="px-5 py-3 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">Subject (CN)</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-medium text-right break-all">
                    {activeMaterial.metadata.subjectCN}
                  </dd>
                </div>
                {activeMaterial.metadata.subjectOU && (
                  <div className="px-5 py-3 flex justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Unit (OU)</dt>
                    <dd className="text-slate-900 dark:text-slate-100 text-right">
                      {activeMaterial.metadata.subjectOU}
                    </dd>
                  </div>
                )}
                {(activeMaterial.metadata.subjectO || activeMaterial.metadata.subjectC) && (
                  <div className="px-5 py-3 flex justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Org / Negara</dt>
                    <dd className="text-slate-900 dark:text-slate-100 text-right">
                      {[activeMaterial.metadata.subjectO, activeMaterial.metadata.subjectC]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </div>
                )}
                <div className="px-5 py-3 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">Algoritma</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-mono tabular-nums text-right">
                    {activeMaterial.metadata.keyAlgorithm} {activeMaterial.metadata.keyBits}-bit
                  </dd>
                </div>
                <div className="px-5 py-3 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">Masa Berlaku</dt>
                  <dd
                    className={`text-right font-mono tabular-nums ${
                      activeMaterial.metadata.isExpired
                        ? 'text-red-700 dark:text-red-400 font-medium'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {formatDateID(activeMaterial.metadata.notBefore)} –{' '}
                    {formatDateID(activeMaterial.metadata.notAfter)}
                  </dd>
                </div>
                <div className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Fingerprint SHA-256</dt>
                    <button
                      type="button"
                      onClick={() => copyText(activeMaterial.metadata.sha256Fingerprint, 'sha256')}
                      className="text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedField === 'sha256' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                          <span className="text-emerald-700 dark:text-emerald-400">Disalin</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Salin</span>
                        </>
                      )}
                    </button>
                  </div>
                  <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all leading-relaxed">
                    {activeMaterial.metadata.sha256Fingerprint}
                  </dd>
                </div>
                <div className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Fingerprint SHA-1</dt>
                    <button
                      type="button"
                      onClick={() => copyText(activeMaterial.metadata.sha1Fingerprint, 'sha1')}
                      className="text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedField === 'sha1' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                          <span className="text-emerald-700 dark:text-emerald-400">Disalin</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Salin</span>
                        </>
                      )}
                    </button>
                  </div>
                  <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all leading-relaxed">
                    {activeMaterial.metadata.sha1Fingerprint}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-center">
              <div className="mx-auto w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500">
                <FileKey2 className="w-5 h-5" />
              </div>
              <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Menyiapkan sertifikat default AED.RSA…
              </h3>
            </div>
          )}

          {certificates.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Daftar Sertifikat ({certificates.length})
                </h3>
                <button
                  type="button"
                  onClick={handleResetDefault}
                  disabled={isResettingDefault}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  Buat Ulang AED.RSA
                </button>
              </div>
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {certificates.map((cert) => {
                  const isActive = cert.metadata.id === activeCertId;
                  return (
                    <li
                      key={cert.metadata.id}
                      className={`px-5 py-3 flex items-center justify-between gap-3 ${
                        isActive
                          ? 'bg-teal-50/50 dark:bg-teal-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectCert(cert.metadata.id)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {cert.metadata.label}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                          CN={cert.metadata.subjectCN} · {cert.metadata.keyBits}-bit
                          {isActive ? ' · Aktif' : ''}
                        </div>
                      </button>
                      {!cert.metadata.isDefault && (
                        <button
                          type="button"
                          onClick={() => onRemoveCert(cert.metadata.id)}
                          aria-label={`Hapus sertifikat ${cert.metadata.label}`}
                          className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
