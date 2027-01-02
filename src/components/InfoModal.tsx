import React, { useEffect, useState } from 'react';
import { FileText, Info, Lock, ShieldCheck, X } from 'lucide-react';
import { InfoModalType, LanguageMode } from '../types';
import { DEFAULT_AED_CERT_DN } from '../lib/certManager';
import { formatVersionTag, getCurrentAppVersion } from '../lib/updateChecker';
import { tr } from '../lib/i18n';
import appIconUrl from '../assets/images/sigpack_app_icon_1797718820994.jpg';

interface InfoModalProps {
  lang?: LanguageMode;
  activeModal: InfoModalType | null;
  onClose: () => void;
}

export const InfoModal: React.FC<InfoModalProps> = ({ lang = 'id', activeModal, onClose }) => {
  const currentYear = new Date().getFullYear();
  const appVersion = formatVersionTag(getCurrentAppVersion());
  const [iconFailed, setIconFailed] = useState(false);

  useEffect(() => {
    if (!activeModal) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activeModal, onClose]);

  if (!activeModal) return null;

  const meta = {
    about: {
      title: tr(lang, 'Tentang Aplikasi', 'About App'),
      icon: Info,
    },
    terms: {
      title: tr(lang, 'Syarat dan Ketentuan', 'Terms & Conditions'),
      icon: FileText,
    },
    privacy: {
      title: tr(lang, 'Kebijakan dan Privasi', 'Privacy Policy'),
      icon: Lock,
    },
  }[activeModal];

  const Icon = meta.icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="info-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Icon className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h2
              id="info-modal-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
            >
              {meta.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto text-sm text-slate-600 dark:text-slate-300 space-y-4 leading-relaxed">
          {activeModal === 'about' && (
            <>
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-lg bg-[#0B1120] border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                  {iconFailed ? (
                    <ShieldCheck className="w-5 h-5 text-teal-400" />
                  ) : (
                    <img
                      src={appIconUrl}
                      alt="Ikon Aplikasi SigPack"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                      onError={() => setIconFailed(true)}
                    />
                  )}
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    SigPack
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {tr(lang, 'Dikembangkan oleh Aed Studio Creative', 'Developed by Aed Studio Creative')} · {appVersion}
                  </p>
                </div>
              </div>

              <p>
                SigPack adalah utilitas penandatanganan APK otomatis yang mendukung
                pemrosesan massal (batch processing), skema tanda tangan{' '}
                <strong className="font-medium text-slate-900 dark:text-slate-100">
                  v1 (JAR/PKCS#7)
                </strong>
                ,{' '}
                <strong className="font-medium text-slate-900 dark:text-slate-100">
                  v2
                </strong>
                , dan{' '}
                <strong className="font-medium text-slate-900 dark:text-slate-100">
                  v3 (APK Signature Scheme)
                </strong>
                , perataan{' '}
                <strong className="font-medium text-slate-900 dark:text-slate-100">
                  zipalign 4-byte
                </strong>
                , serta verifikasi tanda tangan kriptografi secara langsung di perangkat Anda.
              </p>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-1.5 text-xs">
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  Identitas Sertifikat Default
                </p>
                <p className="font-mono text-slate-600 dark:text-slate-400 break-all">
                  File: META-INF/{DEFAULT_AED_CERT_DN.signatureFileName}
                </p>
                <p className="font-mono text-slate-600 dark:text-slate-400 break-all">
                  CN={DEFAULT_AED_CERT_DN.commonName}, OU={DEFAULT_AED_CERT_DN.organizationalUnit}, O={DEFAULT_AED_CERT_DN.organization}, C={DEFAULT_AED_CERT_DN.country}
                </p>
              </div>
            </>
          )}

          {activeModal === 'terms' && (
            <>
              <p>
                Dengan menggunakan aplikasi SigPack, Anda memahami dan menyetujui ketentuan penggunaan berikut:
              </p>
              <div className="space-y-3 text-xs leading-relaxed">
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    1. Penggunaan yang Sah
                  </h3>
                  <p>
                    Pengguna bertanggung jawab penuh atas file APK yang ditandatangani serta memastikan bahwa setiap file yang diproses merupakan hak milik sendiri atau telah memperoleh izin resmi dari pengembang aslinya.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    2. Pengelolaan Sertifikat &amp; Kunci Privat
                  </h3>
                  <p>
                    Anda disarankan menyimpan cadangan file keystore (.p12/.pfx atau .pem/.key) serta kata sandinya di tempat yang aman. Aed Studio Creative tidak bertanggung jawab atas kehilangan kunci privat atau kegagalan pembaruan aplikasi akibat pergantian sertifikat.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    3. Pengujian Sebelum Distribusi
                  </h3>
                  <p>
                    Selalu uji APK hasil penandatanganan pada perangkat atau emulator Android serta verifikasi tanda tangan menggunakan menu Verifikasi APK sebelum didistribusikan kepada pengguna akhir.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    4. Penyediaan Layanan
                  </h3>
                  <p>
                    Aplikasi disediakan sebagaimana adanya tanpa jaminan tersurat maupun tersirat. Aed Studio Creative dapat memperbarui fitur dan ketentuan ini sewaktu-waktu.
                  </p>
                </div>
              </div>
            </>
          )}

          {activeModal === 'privacy' && (
            <>
              <p>
                Privasi dan keamanan kunci tanda tangan Anda adalah prioritas utama kami. Berikut bagaimana SigPack menangani data Anda:
              </p>
              <div className="space-y-3 text-xs leading-relaxed">
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    1. Pemrosesan 100% Lokal
                  </h3>
                  <p>
                    Seluruh file APK, sertifikat (.p12/.pfx/.pem/.key), proses penandatanganan, zipalign, dan verifikasi dijalankan sepenuhnya di memori perangkat/browser Anda. Tidak ada file atau kata sandi keystore yang diunggah ke server eksternal.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    2. Penyimpanan Lokal Browser
                  </h3>
                  <p>
                    SigPack hanya menyimpan preferensi tampilan (mode terang/gelap), pengaturan output, riwayat ringkas penandatanganan, serta sertifikat default AED.RSA di penyimpanan lokal perangkat (localStorage). Sertifikat kustom yang Anda impor tidak disimpan ke penyimpanan permanen.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    3. Akses Folder Tujuan
                  </h3>
                  <p>
                    Jika Anda memilih menyimpan langsung ke folder lokal, izin akses folder hanya diminta saat Anda menekan tombol pemilihan folder dan sepenuhnya berada di bawah kendali browser/sistem operasi Anda.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    4. Tanpa Pelacakan Pihak Ketiga
                  </h3>
                  <p>
                    SigPack tidak menyertakan pelacak iklan, telemetri penggunaan, maupun pengumpulan data pribadi ke pihak ketiga.
                  </p>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-4">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            @ {currentYear} | Aed Studio Creative
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
