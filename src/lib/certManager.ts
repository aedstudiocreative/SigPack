import forge from 'node-forge';
import { CertMetadata } from '../types';
import { binaryStringToBytes, bytesToBase64, bytesToBinaryString, bytesToHexColon, generateId } from './format';

export interface ActiveSigningMaterial {
  metadata: CertMetadata;
  certificate: forge.pki.Certificate;
  certificateChain: forge.pki.Certificate[];
  privateKey: forge.pki.rsa.PrivateKey;
}

export interface Pkcs12AliasOption {
  alias: string;
  subjectCN: string;
  sha256Fingerprint: string;
  certificate: forge.pki.Certificate;
  privateKey: forge.pki.rsa.PrivateKey;
  chain: forge.pki.Certificate[];
}

export interface GenerateCertParams {
  commonName: string;
  organization: string;
  organizationalUnit: string;
  locality: string;
  state: string;
  country: string;
  validityYears: number;
  keyBits: 2048 | 3072 | 4096;
  label?: string;
  alias?: string;
}

function getFieldValue(attrs: forge.pki.CertificateField[], shortName: string): string {
  const field = attrs.find((a) => a.shortName === shortName || a.name === shortName);
  return field && field.value ? String(field.value) : '';
}

function computeCertFingerprints(cert: forge.pki.Certificate): {
  sha256: string;
  sha1: string;
  derBytes: Uint8Array;
} {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const md256 = forge.md.sha256.create();
  md256.update(der);
  const sha256Bytes = binaryStringToBytes(md256.digest().getBytes());

  const md1 = forge.md.sha1.create();
  md1.update(der);
  const sha1Bytes = binaryStringToBytes(md1.digest().getBytes());

  return {
    sha256: bytesToHexColon(sha256Bytes),
    sha1: bytesToHexColon(sha1Bytes),
    derBytes: binaryStringToBytes(der),
  };
}

export function buildCertMetadata(
  cert: forge.pki.Certificate,
  options: {
    id?: string;
    label: string;
    source: 'p12' | 'pem' | 'generated';
    alias?: string;
    isDefault?: boolean;
    chainLength?: number;
    originalFileName?: string;
  }
): CertMetadata {
  const { sha256, sha1 } = computeCertFingerprints(cert);
  const pubKey = cert.publicKey as forge.pki.rsa.PublicKey;
  const keyBits = pubKey && pubKey.n ? pubKey.n.bitLength() : 0;

  const subjectCN = getFieldValue(cert.subject.attributes, 'CN') || '(Tanpa CN)';
  const subjectO = getFieldValue(cert.subject.attributes, 'O');
  const subjectOU = getFieldValue(cert.subject.attributes, 'OU');
  const subjectC = getFieldValue(cert.subject.attributes, 'C');
  const issuerCN = getFieldValue(cert.issuer.attributes, 'CN') || subjectCN;

  const serialFormatted = cert.serialNumber
    .replace(/^0+/, '')
    .toUpperCase() || '00';

  const now = Date.now();
  const isExpired = cert.validity.notAfter.getTime() < now;
  const isSelfSigned =
    cert.issuer.hash === cert.subject.hash ||
    JSON.stringify(cert.issuer.attributes) === JSON.stringify(cert.subject.attributes);

  return {
    id: options.id ?? generateId(),
    label: options.label,
    source: options.source,
    alias: options.alias,
    isDefault: options.isDefault,
    subjectCN,
    subjectO,
    subjectOU,
    subjectC,
    issuerCN,
    serialHex: serialFormatted,
    notBefore: cert.validity.notBefore.toISOString(),
    notAfter: cert.validity.notAfter.toISOString(),
    keyAlgorithm: 'RSA',
    keyBits,
    sha256Fingerprint: sha256,
    sha1Fingerprint: sha1,
    chainLength: options.chainLength ?? 1,
    isExpired,
    isSelfSigned,
    originalFileName: options.originalFileName,
  };
}

export function isJavaKeyStoreFile(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const magic =
    ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return magic === 0xfeedfeed || magic === 0xcececece;
}

export function inspectPkcs12Aliases(
  bytes: Uint8Array,
  password: string
): Pkcs12AliasOption[] {
  if (isJavaKeyStoreFile(bytes)) {
    throw new Error(
      'File ini berformat Java KeyStore (.jks / .bks). Konversi ke PKCS#12 (.p12) dengan perintah: keytool -importkeystore -srckeystore app.jks -destkeystore app.p12 -deststoretype PKCS12'
    );
  }

  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const der = forge.util.createBuffer(bytesToBinaryString(bytes));
    const asn1 = forge.asn1.fromDer(der);
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('mac') || msg.toLowerCase().includes('password') || msg.toLowerCase().includes('decrypt')) {
      throw new Error('Kata sandi keystore salah atau file .p12/.pfx tidak dapat didekripsi.');
    }
    throw new Error(`Gagal membaca file PKCS#12 (.p12/.pfx): ${msg}`);
  }

  const keyBagsById: Array<{ alias: string; localKeyId: string | null; key: forge.pki.rsa.PrivateKey }> = [];

  const shroudedBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
    forge.pki.oids.pkcs8ShroudedKeyBag
  ];
  const plainKeyBags = p12.getBags({ bagType: forge.pki.oids.keyBag })[
    forge.pki.oids.keyBag
  ];
  const allKeyBags = [...(shroudedBags ?? []), ...(plainKeyBags ?? [])];

  for (let i = 0; i < allKeyBags.length; i++) {
    const bag = allKeyBags[i];
    if (!bag?.key) continue;
    const priv = bag.key as forge.pki.rsa.PrivateKey;
    if (!priv.n || !priv.e || !priv.d) {
      throw new Error('Keystore menggunakan kunci non-RSA (misalnya ECDSA/DSA). Saat ini hanya kunci RSA yang didukung.');
    }
    const aliasAttr = bag.attributes?.friendlyName?.[0];
    const localKeyId = bag.attributes?.localKeyId?.[0] ?? null;
    keyBagsById.push({
      alias: aliasAttr ? String(aliasAttr) : `kunci-${i + 1}`,
      localKeyId: localKeyId ? String(localKeyId) : null,
      key: priv,
    });
  }

  if (keyBagsById.length === 0) {
    throw new Error('Tidak ditemukan private key RSA di dalam file keystore ini.');
  }

  const certBags =
    p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const allCerts: Array<{ cert: forge.pki.Certificate; localKeyId: string | null }> = [];
  for (const cb of certBags) {
    if (cb?.cert) {
      allCerts.push({
        cert: cb.cert,
        localKeyId: cb.attributes?.localKeyId?.[0] ? String(cb.attributes.localKeyId[0]) : null,
      });
    }
  }

  if (allCerts.length === 0) {
    throw new Error('Tidak ditemukan sertifikat X.509 di dalam file keystore ini.');
  }

  const options: Pkcs12AliasOption[] = [];
  for (const kb of keyBagsById) {
    let matchedCert: forge.pki.Certificate | null = null;
    if (kb.localKeyId) {
      matchedCert = allCerts.find((c) => c.localKeyId === kb.localKeyId)?.cert ?? null;
    }
    if (!matchedCert) {
      // Match by RSA modulus equality
      const modHex = kb.key.n.toString(16);
      matchedCert =
        allCerts.find((c) => {
          const pk = c.cert.publicKey as forge.pki.rsa.PublicKey;
          return pk?.n && pk.n.toString(16) === modHex;
        })?.cert ?? null;
    }
    if (!matchedCert) {
      matchedCert = allCerts[0].cert;
    }

    const otherCerts = allCerts
      .map((c) => c.cert)
      .filter((c) => c !== matchedCert);
    const { sha256 } = computeCertFingerprints(matchedCert);
    options.push({
      alias: kb.alias,
      subjectCN: getFieldValue(matchedCert.subject.attributes, 'CN') || kb.alias,
      sha256Fingerprint: sha256,
      certificate: matchedCert,
      privateKey: kb.key,
      chain: [matchedCert, ...otherCerts],
    });
  }

  return options;
}

export function activatePkcs12Option(
  option: Pkcs12AliasOption,
  fileName: string
): ActiveSigningMaterial {
  const label = option.alias || option.subjectCN || fileName;
  const metadata = buildCertMetadata(option.certificate, {
    label,
    source: 'p12',
    alias: option.alias,
    chainLength: option.chain.length,
    originalFileName: fileName,
  });
  return {
    metadata,
    certificate: option.certificate,
    certificateChain: option.chain,
    privateKey: option.privateKey,
  };
}

export function parsePemPair(
  certPemText: string,
  keyPemText: string,
  keyPassword?: string,
  labelOverride?: string,
  fileName?: string
): ActiveSigningMaterial {
  const certMatches = certPemText.match(
    /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g
  );
  if (!certMatches || certMatches.length === 0) {
    throw new Error('File sertifikat harus berformat PEM (.pem / .crt) dengan blok BEGIN CERTIFICATE.');
  }

  const certs: forge.pki.Certificate[] = certMatches.map((block) =>
    forge.pki.certificateFromPem(block)
  );
  const leafCert = certs[0];

  let privateKey: forge.pki.rsa.PrivateKey;
  try {
    if (keyPassword && keyPassword.length > 0) {
      privateKey = forge.pki.decryptRsaPrivateKey(
        keyPemText,
        keyPassword
      ) as forge.pki.rsa.PrivateKey;
      if (!privateKey) {
        throw new Error('Kata sandi private key salah.');
      }
    } else {
      privateKey = forge.pki.privateKeyFromPem(keyPemText) as forge.pki.rsa.PrivateKey;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('encrypted') || msg.toLowerCase().includes('password') || msg.toLowerCase().includes('salah')) {
      throw new Error('Private key terenkripsi atau kata sandi salah.');
    }
    throw new Error(`Gagal membaca private key PEM: ${msg}`);
  }

  if (!privateKey || !privateKey.n) {
    throw new Error('Hanya private key RSA yang didukung untuk penandatanganan APK.');
  }

  // Verify modulus matches leaf certificate
  const pubKey = leafCert.publicKey as forge.pki.rsa.PublicKey;
  if (!pubKey?.n || pubKey.n.toString(16) !== privateKey.n.toString(16)) {
    throw new Error('Sertifikat dan private key tidak cocok (modulus RSA berbeda).');
  }

  const subjectCN = getFieldValue(leafCert.subject.attributes, 'CN') || 'Sertifikat PEM';
  const metadata = buildCertMetadata(leafCert, {
    label: labelOverride?.trim() || subjectCN,
    source: 'pem',
    chainLength: certs.length,
    originalFileName: fileName,
  });

  return {
    metadata,
    certificate: leafCert,
    certificateChain: certs,
    privateKey,
  };
}

export async function generateSelfSignedCertificate(
  params: GenerateCertParams
): Promise<ActiveSigningMaterial> {
  // Yield briefly so UI renders loading state before RSA key generation
  await new Promise((resolve) => setTimeout(resolve, 30));

  const keys = await new Promise<forge.pki.rsa.KeyPair>((resolve, reject) => {
    forge.pki.rsa.generateKeyPair(
      { bits: params.keyBits, workers: -1 },
      (err, keypair) => {
        if (err) reject(err);
        else resolve(keypair);
      }
    );
  }).catch(() => {
    // Fallback synchronous generation if web workers blocked in sandbox
    return forge.pki.rsa.generateKeyPair({ bits: params.keyBits });
  });

  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;

  const serialBytes = forge.random.getBytesSync(12);
  let serialHex = forge.util.bytesToHex(serialBytes);
  // Ensure positive ASN.1 integer (clear MSB)
  const firstNibble = parseInt(serialHex[0], 16) & 0x7;
  serialHex = firstNibble.toString(16) + serialHex.slice(1);
  cert.serialNumber = serialHex;

  const now = new Date();
  const notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const notAfter = new Date(now.getTime());
  notAfter.setFullYear(notAfter.getFullYear() + Math.max(1, Math.min(50, params.validityYears)));
  cert.validity.notBefore = notBefore;
  cert.validity.notAfter = notAfter;

  // ASN.1 RDNSequence disimpan dari umum ke spesifik (C -> ST -> L -> O -> OU -> CN)
  // agar RFC 2253 (apksigner, keytool, Android) menampilkannya berurutan: CN, OU, O, C.
  const attrs: forge.pki.CertificateField[] = [];
  if (params.country.trim()) {
    attrs.push({ name: 'countryName', value: params.country.trim().toUpperCase().slice(0, 2) });
  }
  if (params.state.trim()) {
    attrs.push({ name: 'stateOrProvinceName', value: params.state.trim() });
  }
  if (params.locality.trim()) {
    attrs.push({ name: 'localityName', value: params.locality.trim() });
  }
  if (params.organization.trim()) {
    attrs.push({ name: 'organizationName', value: params.organization.trim() });
  }
  if (params.organizationalUnit.trim()) {
    attrs.push({ name: 'organizationalUnitName', value: params.organizationalUnit.trim() });
  }
  if (params.commonName.trim()) {
    attrs.push({ name: 'commonName', value: params.commonName.trim() });
  }

  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    {
      name: 'keyUsage',
      digitalSignature: true,
      keyCertSign: false,
      keyEncipherment: true,
    },
    { name: 'subjectKeyIdentifier' },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const cn = params.commonName.trim() || 'Sertifikat Kustom';
  const resolvedAlias =
    params.alias?.trim() ||
    cn.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
    'sigpack-key';
  const metadata = buildCertMetadata(cert, {
    label: params.label?.trim() || cn,
    source: 'generated',
    alias: resolvedAlias,
    chainLength: 1,
  });

  return {
    metadata,
    certificate: cert,
    certificateChain: [cert],
    privateKey: keys.privateKey,
  };
}

export interface Pkcs12Base64Export {
  blob: Blob;
  base64: string;
  bytesLength: number;
  alias: string;
}

export function exportMaterialToPkcs12Base64(
  material: ActiveSigningMaterial,
  password: string,
  alias?: string
): Pkcs12Base64Export {
  const friendlyName =
    alias?.trim() || material.metadata.alias || material.metadata.subjectCN || 'release-key';
  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(
    material.privateKey,
    material.certificateChain,
    password,
    {
      friendlyName,
      algorithm: '3des',
      generateLocalKeyId: true,
    }
  );
  const der = forge.asn1.toDer(p12Asn1).getBytes();
  const bytes = binaryStringToBytes(der);
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return {
    blob: new Blob([ab], { type: 'application/x-pkcs12' }),
    base64: bytesToBase64(bytes),
    bytesLength: bytes.byteLength,
    alias: friendlyName,
  };
}

export function exportMaterialToPkcs12Blob(
  material: ActiveSigningMaterial,
  password: string,
  alias?: string
): Blob {
  return exportMaterialToPkcs12Base64(material, password, alias).blob;
}

export async function convertFileToSingleLineBase64(
  file: File
): Promise<{ base64: string; bytesLength: number }> {
  const ab = await file.arrayBuffer();
  const bytes = new Uint8Array(ab);
  return {
    base64: bytesToBase64(bytes),
    bytesLength: bytes.byteLength,
  };
}

export function exportMaterialToPemFiles(material: ActiveSigningMaterial): {
  certPem: string;
  keyPem: string;
} {
  const certPem = material.certificateChain
    .map((c) => forge.pki.certificateToPem(c))
    .join('\n');
  const keyPem = forge.pki.privateKeyToPem(material.privateKey);
  return { certPem, keyPem };
}

export function getCertificateDerBytes(cert: forge.pki.Certificate): Uint8Array {
  return binaryStringToBytes(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes());
}

export function getPublicKeySpkiDerBytes(pubKey: forge.pki.rsa.PublicKey): Uint8Array {
  return binaryStringToBytes(forge.asn1.toDer(forge.pki.publicKeyToAsn1(pubKey)).getBytes());
}

export function parseCertificateFromDer(derBytes: Uint8Array): {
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
} {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(bytesToBinaryString(derBytes)));
  const cert = forge.pki.certificateFromAsn1(asn1);
  const meta = buildCertMetadata(cert, {
    label: 'Signer',
    source: 'pem',
  });
  return {
    subjectCN: meta.subjectCN,
    subjectOU: meta.subjectOU,
    subjectO: meta.subjectO,
    subjectC: meta.subjectC,
    issuerCN: meta.issuerCN,
    serialHex: meta.serialHex,
    notBefore: meta.notBefore,
    notAfter: meta.notAfter,
    sha256Fingerprint: meta.sha256Fingerprint,
    sha1Fingerprint: meta.sha1Fingerprint,
    keyBits: meta.keyBits,
    isExpired: meta.isExpired,
  };
}

export const DEFAULT_AED_CERT_ID = 'default-aed-rsa-cert';
const DEFAULT_AED_STORAGE_KEY = 'sigpack_default_aed_rsa_v2';

export const DEFAULT_AED_CERT_DN = {
  commonName: 'AED STUDIO CREATIVE',
  organizationalUnit: 'MALANGBONG',
  organization: 'GARUT',
  country: 'ID',
  alias: 'AED',
  signatureFileName: 'AED.RSA',
  label: '(default)',
  validityYears: 25,
  keyBits: 2048 as const,
};

function buildDefaultAedMaterialFromCertKey(
  cert: forge.pki.Certificate,
  privateKey: forge.pki.rsa.PrivateKey
): ActiveSigningMaterial {
  const metadata = buildCertMetadata(cert, {
    id: DEFAULT_AED_CERT_ID,
    label: DEFAULT_AED_CERT_DN.label,
    source: 'generated',
    alias: DEFAULT_AED_CERT_DN.alias,
    isDefault: true,
    chainLength: 1,
    originalFileName: DEFAULT_AED_CERT_DN.signatureFileName,
  });
  return {
    metadata,
    certificate: cert,
    certificateChain: [cert],
    privateKey,
  };
}

/**
 * Loads the persisted default AED.RSA signing certificate (CN=AED STUDIO CREATIVE,
 * OU=MALANGBONG, O=GARUT, C=ID) from localStorage, or generates it locally on first run.
 */
export async function loadOrCreateDefaultAedCertificate(
  forceRegenerate = false
): Promise<ActiveSigningMaterial> {
  if (!forceRegenerate && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(DEFAULT_AED_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { certPem?: string; keyPem?: string };
        if (parsed.certPem && parsed.keyPem) {
          const cert = forge.pki.certificateFromPem(parsed.certPem);
          const privateKey = forge.pki.privateKeyFromPem(
            parsed.keyPem
          ) as forge.pki.rsa.PrivateKey;
          return buildDefaultAedMaterialFromCertKey(cert, privateKey);
        }
      }
    } catch {
      // Regenerate below if cached copy is corrupted
    }
  }

  const generated = await generateSelfSignedCertificate({
    commonName: DEFAULT_AED_CERT_DN.commonName,
    organizationalUnit: DEFAULT_AED_CERT_DN.organizationalUnit,
    organization: DEFAULT_AED_CERT_DN.organization,
    locality: '',
    state: '',
    country: DEFAULT_AED_CERT_DN.country,
    validityYears: DEFAULT_AED_CERT_DN.validityYears,
    keyBits: DEFAULT_AED_CERT_DN.keyBits,
    label: DEFAULT_AED_CERT_DN.label,
  });

  if (typeof localStorage !== 'undefined') {
    try {
      const { certPem, keyPem } = exportMaterialToPemFiles(generated);
      localStorage.setItem(
        DEFAULT_AED_STORAGE_KEY,
        JSON.stringify({ certPem, keyPem })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  return buildDefaultAedMaterialFromCertKey(
    generated.certificate,
    generated.privateKey
  );
}
