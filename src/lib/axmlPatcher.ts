import { crc32 } from './format';

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;

const ATTR_RES_MIN_SDK = 0x0101020c;
const ATTR_RES_TARGET_SDK = 0x01010270;
const ATTR_RES_COMPILE_SDK = 0x01010572;

const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const STRING_POOL_UTF8_FLAG = 0x0100;

export const ANDROID_API_LABELS: Record<number, string> = {
  19: 'Android 4.4',
  20: 'Android 4.4W',
  21: 'Android 5.0',
  22: 'Android 5.1',
  23: 'Android 6.0',
  24: 'Android 7.0',
  25: 'Android 7.1',
  26: 'Android 8.0',
  27: 'Android 8.1',
  28: 'Android 9',
  29: 'Android 10',
  30: 'Android 11',
  31: 'Android 12',
  32: 'Android 12L',
  33: 'Android 13',
  34: 'Android 14',
  35: 'Android 15',
  36: 'Android 16',
  37: 'Android 17',
};

export function formatAndroidApiLabel(api?: number | null): string {
  if (!api || !Number.isFinite(api)) return 'Tidak terdeteksi';
  const ver = ANDROID_API_LABELS[api];
  return ver ? `${ver} (API ${api})` : `API ${api}`;
}

export interface ManifestSdkInfo {
  minSdkVersion?: number;
  targetSdkVersion?: number;
  compileSdkVersion?: number;
  packageName?: string;
}

export interface PatchTargetSdkResult {
  bytes: Uint8Array;
  changed: boolean;
  previousTargetSdk?: number;
  newTargetSdk?: number;
  previousCompileSdk?: number;
  newCompileSdk?: number;
  minSdkVersion?: number;
  crc32: number;
  reason?: string;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const utf16Decoder = new TextDecoder('utf-16le', { fatal: false });

function decodeUtf8Length(bytes: Uint8Array, offset: number): { len: number; next: number } {
  const b0 = bytes[offset];
  if ((b0 & 0x80) !== 0 && offset + 1 < bytes.length) {
    return { len: ((b0 & 0x7f) << 8) | bytes[offset + 1], next: offset + 2 };
  }
  return { len: b0, next: offset + 1 };
}

function decodeUtf16Length(view: DataView, offset: number): { len: number; next: number } {
  const w0 = view.getUint16(offset, true);
  if ((w0 & 0x8000) !== 0 && offset + 4 <= view.byteLength) {
    const w1 = view.getUint16(offset + 2, true);
    return { len: ((w0 & 0x7fff) << 16) | w1, next: offset + 4 };
  }
  return { len: w0, next: offset + 2 };
}

function parseStringPool(bytes: Uint8Array, offset: number, headerSize: number, chunkSize: number): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (offset + 28 > bytes.length || offset + chunkSize > bytes.length) return [];

  const stringCount = view.getUint32(offset + 8, true);
  const flags = view.getUint32(offset + 16, true);
  const stringsStart = view.getUint32(offset + 20, true);
  const isUtf8 = (flags & STRING_POOL_UTF8_FLAG) !== 0;

  const offsetsBase = offset + headerSize;
  const dataBase = offset + stringsStart;
  const out: string[] = new Array(stringCount);

  for (let i = 0; i < stringCount; i++) {
    const offPos = offsetsBase + i * 4;
    if (offPos + 4 > offset + chunkSize) {
      out[i] = '';
      continue;
    }
    const strRel = view.getUint32(offPos, true);
    const pos = dataBase + strRel;
    if (pos >= offset + chunkSize) {
      out[i] = '';
      continue;
    }
    if (isUtf8) {
      const charLenInfo = decodeUtf8Length(bytes, pos);
      const byteLenInfo = decodeUtf8Length(bytes, charLenInfo.next);
      const end = Math.min(offset + chunkSize, byteLenInfo.next + byteLenInfo.len);
      out[i] = utf8Decoder.decode(bytes.subarray(byteLenInfo.next, end));
    } else {
      const unitLenInfo = decodeUtf16Length(view, pos);
      const end = Math.min(offset + chunkSize, unitLenInfo.next + unitLenInfo.len * 2);
      out[i] = utf16Decoder.decode(bytes.subarray(unitLenInfo.next, end));
    }
  }
  return out;
}

interface ParsedAxmlLayout {
  strings: string[];
  resourceIds: number[];
  elements: Array<{
    name: string;
    attrs: Array<{
      name: string;
      resId: number | null;
      attrOffset: number;
      rawValueIdx: number;
      dataType: number;
      data: number;
    }>;
  }>;
}

function isValidAxml(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = view.getUint16(0, true);
  const headerSize = view.getUint16(2, true);
  const fileSize = view.getUint32(4, true);
  return type === RES_XML_TYPE && headerSize >= 8 && fileSize <= bytes.length;
}

function parseAxmlLayout(bytes: Uint8Array): ParsedAxmlLayout | null {
  if (!isValidAxml(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const xmlHeaderSize = view.getUint16(2, true);
  const xmlSize = Math.min(bytes.length, view.getUint32(4, true));

  let strings: string[] = [];
  let resourceIds: number[] = [];
  const elements: ParsedAxmlLayout['elements'] = [];

  let cursor = xmlHeaderSize;
  while (cursor + 8 <= xmlSize) {
    const chunkType = view.getUint16(cursor, true);
    const headerSize = view.getUint16(cursor + 2, true);
    const chunkSize = view.getUint32(cursor + 4, true);
    if (chunkSize < 8 || cursor + chunkSize > xmlSize) break;

    if (chunkType === RES_STRING_POOL_TYPE) {
      strings = parseStringPool(bytes, cursor, headerSize, chunkSize);
    } else if (chunkType === RES_XML_RESOURCE_MAP_TYPE) {
      const count = Math.floor((chunkSize - headerSize) / 4);
      resourceIds = new Array(count);
      for (let i = 0; i < count; i++) {
        resourceIds[i] = view.getUint32(cursor + headerSize + i * 4, true);
      }
    } else if (chunkType === RES_XML_START_ELEMENT_TYPE && chunkSize >= 36) {
      const extOffset = cursor + headerSize;
      const nameIdx = view.getUint32(extOffset + 4, true);
      const attrStart = view.getUint16(extOffset + 8, true);
      const attrSize = view.getUint16(extOffset + 10, true);
      const attrCount = view.getUint16(extOffset + 12, true);
      const elemName = strings[nameIdx] ?? '';
      const attrs: ParsedAxmlLayout['elements'][number]['attrs'] = [];

      if (attrSize >= 20) {
        const attrsBase = extOffset + attrStart;
        for (let i = 0; i < attrCount; i++) {
          const ao = attrsBase + i * attrSize;
          if (ao + 20 > cursor + chunkSize) break;
          const attrNameIdx = view.getUint32(ao + 4, true);
          const rawValueIdx = view.getUint32(ao + 8, true);
          const dataType = view.getUint8(ao + 15);
          const data = view.getUint32(ao + 16, true);
          attrs.push({
            name: strings[attrNameIdx] ?? '',
            resId: attrNameIdx < resourceIds.length ? resourceIds[attrNameIdx] : null,
            attrOffset: ao,
            rawValueIdx,
            dataType,
            data,
          });
        }
      }

      elements.push({ name: elemName, attrs });
    }

    cursor += chunkSize;
  }

  return { strings, resourceIds, elements };
}

function readIntAttrValue(
  attr: ParsedAxmlLayout['elements'][number]['attrs'][number],
  strings: string[]
): number | undefined {
  if (attr.dataType === TYPE_INT_DEC || attr.dataType === TYPE_INT_HEX) {
    return attr.data;
  }
  if (attr.dataType === 0x03 && attr.data < strings.length) {
    const parsed = parseInt(strings[attr.data], 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function inspectAndroidManifestSdk(axmlBytes: Uint8Array): ManifestSdkInfo | null {
  const layout = parseAxmlLayout(axmlBytes);
  if (!layout) return null;

  const info: ManifestSdkInfo = {};
  for (const elem of layout.elements) {
    if (elem.name === 'manifest') {
      for (const attr of elem.attrs) {
        if (attr.resId === ATTR_RES_COMPILE_SDK || attr.name === 'compileSdkVersion') {
          info.compileSdkVersion = readIntAttrValue(attr, layout.strings);
        } else if (attr.name === 'package' && attr.dataType === 0x03 && attr.data < layout.strings.length) {
          info.packageName = layout.strings[attr.data];
        }
      }
    } else if (elem.name === 'uses-sdk') {
      for (const attr of elem.attrs) {
        if (attr.resId === ATTR_RES_MIN_SDK || attr.name === 'minSdkVersion') {
          info.minSdkVersion = readIntAttrValue(attr, layout.strings);
        } else if (attr.resId === ATTR_RES_TARGET_SDK || attr.name === 'targetSdkVersion') {
          info.targetSdkVersion = readIntAttrValue(attr, layout.strings);
        }
      }
    }
  }
  return info;
}

/**
 * Losslessly upgrades android:targetSdkVersion (and android:compileSdkVersion if present)
 * in binary AndroidManifest.xml without changing chunk sizes or string pools.
 * Never touches minSdkVersion and never downgrades an already-higher targetSdkVersion.
 */
export function patchAndroidManifestTargetSdk(
  axmlBytes: Uint8Array,
  desiredTargetSdk: number
): PatchTargetSdkResult {
  const out = new Uint8Array(axmlBytes.length);
  out.set(axmlBytes);

  const layout = parseAxmlLayout(out);
  if (!layout) {
    return {
      bytes: out,
      changed: false,
      crc32: crc32(out),
      reason: 'AndroidManifest.xml bukan format Android Binary XML (AXML) yang valid.',
    };
  }

  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let changed = false;
  let previousTargetSdk: number | undefined;
  let newTargetSdk: number | undefined;
  let previousCompileSdk: number | undefined;
  let newCompileSdk: number | undefined;
  let minSdkVersion: number | undefined;
  let foundTargetAttr = false;

  for (const elem of layout.elements) {
    if (elem.name === 'uses-sdk') {
      for (const attr of elem.attrs) {
        if (attr.resId === ATTR_RES_MIN_SDK || attr.name === 'minSdkVersion') {
          minSdkVersion = readIntAttrValue(attr, layout.strings);
        }
        if (attr.resId === ATTR_RES_TARGET_SDK || attr.name === 'targetSdkVersion') {
          foundTargetAttr = true;
          const current = readIntAttrValue(attr, layout.strings);
          previousTargetSdk = current;
          if (current !== undefined && current < desiredTargetSdk) {
            // Write as TYPE_INT_DEC in-place (exact same 20-byte ResXMLTree_attribute layout)
            view.setUint32(attr.attrOffset + 8, 0xffffffff, true); // rawValue = null
            view.setUint16(attr.attrOffset + 12, 8, true); // Res_value.size
            view.setUint8(attr.attrOffset + 14, 0); // res0
            view.setUint8(attr.attrOffset + 15, TYPE_INT_DEC); // dataType
            view.setUint32(attr.attrOffset + 16, desiredTargetSdk, true); // data
            newTargetSdk = desiredTargetSdk;
            changed = true;
          } else {
            newTargetSdk = current;
          }
        }
      }
    } else if (elem.name === 'manifest') {
      for (const attr of elem.attrs) {
        if (attr.resId === ATTR_RES_COMPILE_SDK || attr.name === 'compileSdkVersion') {
          const current = readIntAttrValue(attr, layout.strings);
          previousCompileSdk = current;
          if (current !== undefined && current < desiredTargetSdk) {
            view.setUint32(attr.attrOffset + 8, 0xffffffff, true);
            view.setUint16(attr.attrOffset + 12, 8, true);
            view.setUint8(attr.attrOffset + 14, 0);
            view.setUint8(attr.attrOffset + 15, TYPE_INT_DEC);
            view.setUint32(attr.attrOffset + 16, desiredTargetSdk, true);
            newCompileSdk = desiredTargetSdk;
            changed = true;
          } else {
            newCompileSdk = current;
          }
        }
      }
    }
  }

  let reason: string | undefined;
  if (!foundTargetAttr) {
    reason = 'Atribut android:targetSdkVersion tidak ditemukan pada <uses-sdk> di AndroidManifest.xml.';
  } else if (!changed && previousTargetSdk !== undefined && previousTargetSdk >= desiredTargetSdk) {
    reason = `targetSdkVersion sudah API ${previousTargetSdk} (≥ API ${desiredTargetSdk}).`;
  }

  return {
    bytes: out,
    changed,
    previousTargetSdk,
    newTargetSdk,
    previousCompileSdk,
    newCompileSdk,
    minSdkVersion,
    crc32: crc32(out),
    reason,
  };
}
