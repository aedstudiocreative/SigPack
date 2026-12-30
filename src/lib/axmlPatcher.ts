import { crc32 } from './format';

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;

const RES_XML_END_ELEMENT_TYPE = 0x0103;

const ATTR_RES_VERSION_CODE = 0x0101021b;
const ATTR_RES_VERSION_NAME = 0x0101021c;
const ATTR_RES_MIN_SDK = 0x0101020c;
const ATTR_RES_TARGET_SDK = 0x01010270;
const ATTR_RES_COMPILE_SDK = 0x01010572;
const ATTR_RES_DEBUGGABLE = 0x0101000f;
const ATTR_RES_ALLOW_BACKUP = 0x01010280;
const ATTR_RES_NAME = 0x01010003;
const ATTR_RES_LABEL = 0x01010001;
const ATTR_RES_EXPORTED = 0x01010010;

const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const TYPE_INT_BOOLEAN = 0x12;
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

export interface ManifestComponentSummary {
  name: string;
  exported?: boolean;
}

export interface FullManifestInfo extends ManifestSdkInfo {
  versionCode?: number;
  versionName?: string;
  appLabel?: string;
  debuggable?: boolean;
  hasDebuggableAttr: boolean;
  allowBackup?: boolean;
  hasAllowBackupAttr: boolean;
  permissions: string[];
  activities: ManifestComponentSummary[];
  services: ManifestComponentSummary[];
  receivers: ManifestComponentSummary[];
  providers: ManifestComponentSummary[];
  isValid: boolean;
}

export interface ManifestPatchRequest {
  packageName?: string;
  versionCode?: number;
  versionName?: string;
  minSdkVersion?: number;
  targetSdkVersion?: number;
  compileSdkVersion?: number;
  debuggable?: boolean;
  allowBackup?: boolean;
  removePermissions?: string[];
}

export interface PatchManifestFullResult {
  bytes: Uint8Array;
  changed: boolean;
  changes: string[];
  crc32: number;
  reason?: string;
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
const utf8Encoder = new TextEncoder();
const utf16Decoder = new TextDecoder('utf-16le', { fatal: false });

function decodeUtf8Length(bytes: Uint8Array, offset: number): { len: number; next: number } {
  const b0 = bytes[offset];
  if ((b0 & 0x80) !== 0 && offset + 1 < bytes.length) {
    return { len: ((b0 & 0x7f) << 8) | bytes[offset + 1], next: offset + 2 };
  }
  return { len: b0, next: offset + 1 };
}

function encodeUtf8Length(len: number): number[] {
  if (len <= 0x7f) return [len];
  return [((len >> 8) & 0x7f) | 0x80, len & 0xff];
}

function decodeUtf16Length(view: DataView, offset: number): { len: number; next: number } {
  const w0 = view.getUint16(offset, true);
  if ((w0 & 0x8000) !== 0 && offset + 4 <= view.byteLength) {
    const w1 = view.getUint16(offset + 2, true);
    return { len: ((w0 & 0x7fff) << 16) | w1, next: offset + 4 };
  }
  return { len: w0, next: offset + 2 };
}

function encodeUtf16Length(units: number): number[] {
  if (units <= 0x7fff) {
    return [units & 0xff, (units >> 8) & 0xff];
  }
  const hi = ((units >> 16) & 0x7fff) | 0x8000;
  const lo = units & 0xffff;
  return [hi & 0xff, (hi >> 8) & 0xff, lo & 0xff, (lo >> 8) & 0xff];
}

function encodeUtf16LeString(str: string): Uint8Array {
  const out = new Uint8Array(str.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < str.length; i++) {
    view.setUint16(i * 2, str.charCodeAt(i), true);
  }
  return out;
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

interface ParsedAxmlAttr {
  name: string;
  resId: number | null;
  attrOffset: number;
  rawValueIdx: number;
  dataType: number;
  data: number;
}

interface ParsedAxmlElement {
  name: string;
  chunkStart: number;
  chunkEnd: number;
  attrs: ParsedAxmlAttr[];
}

interface ParsedAxmlLayout {
  xmlHeaderSize: number;
  xmlSize: number;
  stringPoolOffset: number;
  stringPoolSize: number;
  strings: string[];
  resourceIds: number[];
  elements: ParsedAxmlElement[];
  rawChunks: Array<{ type: number; start: number; end: number; nameIdx?: number }>;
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

  let stringPoolOffset = -1;
  let stringPoolSize = 0;
  let strings: string[] = [];
  let resourceIds: number[] = [];
  const elements: ParsedAxmlElement[] = [];
  const rawChunks: ParsedAxmlLayout['rawChunks'] = [];

  let cursor = xmlHeaderSize;
  while (cursor + 8 <= xmlSize) {
    const chunkType = view.getUint16(cursor, true);
    const headerSize = view.getUint16(cursor + 2, true);
    const chunkSize = view.getUint32(cursor + 4, true);
    if (chunkSize < 8 || cursor + chunkSize > xmlSize) break;

    if (chunkType === RES_STRING_POOL_TYPE && stringPoolOffset < 0) {
      stringPoolOffset = cursor;
      stringPoolSize = chunkSize;
      strings = parseStringPool(bytes, cursor, headerSize, chunkSize);
      rawChunks.push({ type: chunkType, start: cursor, end: cursor + chunkSize });
    } else if (chunkType === RES_XML_RESOURCE_MAP_TYPE) {
      const count = Math.floor((chunkSize - headerSize) / 4);
      resourceIds = new Array(count);
      for (let i = 0; i < count; i++) {
        resourceIds[i] = view.getUint32(cursor + headerSize + i * 4, true);
      }
      rawChunks.push({ type: chunkType, start: cursor, end: cursor + chunkSize });
    } else if (chunkType === RES_XML_START_ELEMENT_TYPE && chunkSize >= 36) {
      const extOffset = cursor + headerSize;
      const nameIdx = view.getUint32(extOffset + 4, true);
      const attrStart = view.getUint16(extOffset + 8, true);
      const attrSize = view.getUint16(extOffset + 10, true);
      const attrCount = view.getUint16(extOffset + 12, true);
      const elemName = strings[nameIdx] ?? '';
      const attrs: ParsedAxmlAttr[] = [];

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

      elements.push({ name: elemName, chunkStart: cursor, chunkEnd: cursor + chunkSize, attrs });
      rawChunks.push({ type: chunkType, start: cursor, end: cursor + chunkSize, nameIdx });
    } else if (chunkType === RES_XML_END_ELEMENT_TYPE && chunkSize >= 24) {
      const extOffset = cursor + headerSize;
      const nameIdx = view.getUint32(extOffset + 4, true);
      rawChunks.push({ type: chunkType, start: cursor, end: cursor + chunkSize, nameIdx });
    } else {
      rawChunks.push({ type: chunkType, start: cursor, end: cursor + chunkSize });
    }

    cursor += chunkSize;
  }

  return { xmlHeaderSize, xmlSize, stringPoolOffset, stringPoolSize, strings, resourceIds, elements, rawChunks };
}

function readIntAttrValue(attr: ParsedAxmlAttr, strings: string[]): number | undefined {
  if (attr.dataType === TYPE_INT_DEC || attr.dataType === TYPE_INT_HEX) {
    return attr.data;
  }
  if (attr.dataType === TYPE_STRING && attr.data < strings.length) {
    const parsed = parseInt(strings[attr.data], 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readStringAttrValue(attr: ParsedAxmlAttr, strings: string[]): string | undefined {
  if (attr.dataType === TYPE_STRING && attr.data < strings.length) {
    return strings[attr.data];
  }
  if (attr.rawValueIdx !== 0xffffffff && attr.rawValueIdx < strings.length) {
    return strings[attr.rawValueIdx];
  }
  return undefined;
}

function readBoolAttrValue(attr: ParsedAxmlAttr, strings: string[]): boolean | undefined {
  if (attr.dataType === TYPE_INT_BOOLEAN || attr.dataType === TYPE_INT_DEC || attr.dataType === TYPE_INT_HEX) {
    return attr.data !== 0;
  }
  if (attr.dataType === TYPE_STRING && attr.data < strings.length) {
    const v = strings[attr.data].toLowerCase();
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return undefined;
}

function writeIntAttr(view: DataView, attrOffset: number, value: number): void {
  view.setUint32(attrOffset + 8, 0xffffffff, true); // rawValue = null
  view.setUint16(attrOffset + 12, 8, true); // Res_value.size
  view.setUint8(attrOffset + 14, 0); // res0
  view.setUint8(attrOffset + 15, TYPE_INT_DEC);
  view.setUint32(attrOffset + 16, value >>> 0, true);
}

function writeBoolAttr(view: DataView, attrOffset: number, value: boolean): void {
  view.setUint32(attrOffset + 8, 0xffffffff, true);
  view.setUint16(attrOffset + 12, 8, true);
  view.setUint8(attrOffset + 14, 0);
  view.setUint8(attrOffset + 15, TYPE_INT_BOOLEAN);
  view.setUint32(attrOffset + 16, value ? 0xffffffff : 0x00000000, true);
}

function writeStringAttr(view: DataView, attrOffset: number, stringIndex: number): void {
  view.setUint32(attrOffset + 8, stringIndex, true); // rawValue = stringIndex
  view.setUint16(attrOffset + 12, 8, true);
  view.setUint8(attrOffset + 14, 0);
  view.setUint8(attrOffset + 15, TYPE_STRING);
  view.setUint32(attrOffset + 16, stringIndex, true);
}

/**
 * Append new strings to the end of the AXML RES_STRING_POOL_TYPE chunk while keeping
 * every existing string index and style offset completely untouched.
 */
function appendStringsToAxmlPool(
  axmlBytes: Uint8Array,
  newStrings: string[]
): { bytes: Uint8Array; indexMap: Map<string, number> } {
  const indexMap = new Map<string, number>();
  if (newStrings.length === 0) return { bytes: axmlBytes, indexMap };

  const layout = parseAxmlLayout(axmlBytes);
  if (!layout || layout.stringPoolOffset < 0) {
    return { bytes: axmlBytes, indexMap };
  }

  // Reuse existing indices when possible
  const toAppend: string[] = [];
  for (const s of newStrings) {
    if (indexMap.has(s)) continue;
    const existingIdx = layout.strings.indexOf(s);
    if (existingIdx >= 0) {
      indexMap.set(s, existingIdx);
    } else {
      const assigned = layout.strings.length + toAppend.length;
      indexMap.set(s, assigned);
      toAppend.push(s);
    }
  }
  if (toAppend.length === 0) {
    return { bytes: axmlBytes, indexMap };
  }

  const view = new DataView(axmlBytes.buffer, axmlBytes.byteOffset, axmlBytes.byteLength);
  const spStart = layout.stringPoolOffset;
  const spHeaderSize = view.getUint16(spStart + 2, true);
  const spChunkSize = view.getUint32(spStart + 4, true);
  const oldStringCount = view.getUint32(spStart + 8, true);
  const styleCount = view.getUint32(spStart + 12, true);
  const flags = view.getUint32(spStart + 16, true);
  const oldStringsStart = view.getUint32(spStart + 20, true);
  const oldStylesStart = view.getUint32(spStart + 24, true);
  const isUtf8 = (flags & STRING_POOL_UTF8_FLAG) !== 0;

  const oldStringOffsets = axmlBytes.subarray(spStart + spHeaderSize, spStart + spHeaderSize + oldStringCount * 4);
  const oldStyleOffsets =
    styleCount > 0
      ? axmlBytes.subarray(
          spStart + spHeaderSize + oldStringCount * 4,
          spStart + spHeaderSize + (oldStringCount + styleCount) * 4
        )
      : new Uint8Array(0);

  const oldStringDataEnd =
    styleCount > 0 && oldStylesStart > oldStringsStart ? spStart + oldStylesStart : spStart + spChunkSize;
  const oldStringData = axmlBytes.subarray(spStart + oldStringsStart, oldStringDataEnd);
  const oldStyleData =
    styleCount > 0 && oldStylesStart > 0 ? axmlBytes.subarray(spStart + oldStylesStart, spStart + spChunkSize) : new Uint8Array(0);

  // Encode new strings
  const appendedChunks: Uint8Array[] = [];
  const appendedOffsets: number[] = [];
  let cursorRel = oldStringData.length;

  for (const str of toAppend) {
    appendedOffsets.push(cursorRel);
    let encoded: Uint8Array;
    if (isUtf8) {
      const utf8 = utf8Encoder.encode(str);
      const len1 = encodeUtf8Length(str.length);
      const len2 = encodeUtf8Length(utf8.length);
      encoded = new Uint8Array(len1.length + len2.length + utf8.length + 1);
      encoded.set(len1, 0);
      encoded.set(len2, len1.length);
      encoded.set(utf8, len1.length + len2.length);
      // trailing NUL is already 0
    } else {
      const utf16 = encodeUtf16LeString(str);
      const len1 = encodeUtf16Length(str.length);
      encoded = new Uint8Array(len1.length + utf16.length + 2);
      encoded.set(len1, 0);
      encoded.set(utf16, len1.length);
      // trailing 2-byte NUL is already 0
    }
    appendedChunks.push(encoded);
    cursorRel += encoded.length;
  }

  const newStringCount = oldStringCount + toAppend.length;
  const newOffsetsTotalSize = (newStringCount + styleCount) * 4;
  const newStringsStart = spHeaderSize + newOffsetsTotalSize;
  const unpaddedStringDataSize = cursorRel;
  const padBytes = (4 - (unpaddedStringDataSize % 4)) % 4;
  const paddedStringDataSize = unpaddedStringDataSize + padBytes;
  const newStylesStart = styleCount > 0 ? newStringsStart + paddedStringDataSize : 0;
  const newSpChunkSize = newStringsStart + paddedStringDataSize + oldStyleData.length;

  const newSp = new Uint8Array(newSpChunkSize);
  const newSpView = new DataView(newSp.buffer);
  newSpView.setUint16(0, RES_STRING_POOL_TYPE, true);
  newSpView.setUint16(2, spHeaderSize, true);
  newSpView.setUint32(4, newSpChunkSize, true);
  newSpView.setUint32(8, newStringCount, true);
  newSpView.setUint32(12, styleCount, true);
  newSpView.setUint32(16, flags, true);
  newSpView.setUint32(20, newStringsStart, true);
  newSpView.setUint32(24, newStylesStart, true);

  // Copy old string offsets
  newSp.set(oldStringOffsets, spHeaderSize);
  // Write appended string offsets
  for (let i = 0; i < appendedOffsets.length; i++) {
    newSpView.setUint32(spHeaderSize + (oldStringCount + i) * 4, appendedOffsets[i], true);
  }
  // Copy old style offsets
  if (oldStyleOffsets.length > 0) {
    newSp.set(oldStyleOffsets, spHeaderSize + newStringCount * 4);
  }
  // Copy old string data
  newSp.set(oldStringData, newStringsStart);
  // Write appended string data
  let writePos = newStringsStart + oldStringData.length;
  for (const chunk of appendedChunks) {
    newSp.set(chunk, writePos);
    writePos += chunk.length;
  }
  // Copy style data
  if (oldStyleData.length > 0) {
    newSp.set(oldStyleData, newStylesStart);
  }

  const before = axmlBytes.subarray(0, spStart);
  const after = axmlBytes.subarray(spStart + spChunkSize);
  const result = new Uint8Array(before.length + newSp.length + after.length);
  result.set(before, 0);
  result.set(newSp, before.length);
  result.set(after, before.length + newSp.length);

  // Update root RES_XML_TYPE total fileSize
  const resView = new DataView(result.buffer);
  resView.setUint32(4, result.length, true);

  return { bytes: result, indexMap };
}

function removePermissionElements(
  axmlBytes: Uint8Array,
  toRemove: Set<string>
): { bytes: Uint8Array; removed: string[] } {
  if (toRemove.size === 0) return { bytes: axmlBytes, removed: [] };
  const layout = parseAxmlLayout(axmlBytes);
  if (!layout) return { bytes: axmlBytes, removed: [] };

  const skipRanges: Array<{ start: number; end: number }> = [];
  const removed: string[] = [];

  for (let i = 0; i < layout.rawChunks.length; i++) {
    const ch = layout.rawChunks[i];
    if (ch.type !== RES_XML_START_ELEMENT_TYPE || ch.nameIdx === undefined) continue;
    const elemName = layout.strings[ch.nameIdx];
    if (elemName !== 'uses-permission') continue;

    // Confirm matching END_ELEMENT directly follows (no nested children)
    const next = layout.rawChunks[i + 1];
    if (!next || next.type !== RES_XML_END_ELEMENT_TYPE || next.nameIdx !== ch.nameIdx) continue;

    const parsedElem = layout.elements.find((e) => e.chunkStart === ch.start);
    const nameAttr = parsedElem?.attrs.find((a) => a.resId === ATTR_RES_NAME || a.name === 'name');
    const permName = nameAttr ? readStringAttrValue(nameAttr, layout.strings) : undefined;
    if (permName && toRemove.has(permName)) {
      skipRanges.push({ start: ch.start, end: next.end });
      removed.push(permName);
      i++; // skip paired END_ELEMENT
    }
  }

  if (skipRanges.length === 0) return { bytes: axmlBytes, removed: [] };

  const kept: Uint8Array[] = [];
  let cursor = 0;
  let totalLen = 0;
  for (const r of skipRanges) {
    if (r.start > cursor) {
      const slice = axmlBytes.subarray(cursor, r.start);
      kept.push(slice);
      totalLen += slice.length;
    }
    cursor = r.end;
  }
  if (cursor < axmlBytes.length) {
    const tail = axmlBytes.subarray(cursor);
    kept.push(tail);
    totalLen += tail.length;
  }

  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of kept) {
    out.set(part, pos);
    pos += part.length;
  }
  const view = new DataView(out.buffer);
  view.setUint32(4, out.length, true);
  return { bytes: out, removed };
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
        } else if (attr.name === 'package') {
          info.packageName = readStringAttrValue(attr, layout.strings);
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

export function inspectAndroidManifestFull(axmlBytes: Uint8Array): FullManifestInfo | null {
  const layout = parseAxmlLayout(axmlBytes);
  if (!layout) return null;

  const permissions = new Set<string>();
  const activities: ManifestComponentSummary[] = [];
  const services: ManifestComponentSummary[] = [];
  const receivers: ManifestComponentSummary[] = [];
  const providers: ManifestComponentSummary[] = [];

  const info: FullManifestInfo = {
    hasDebuggableAttr: false,
    hasAllowBackupAttr: false,
    permissions: [],
    activities,
    services,
    receivers,
    providers,
    isValid: true,
  };

  for (const elem of layout.elements) {
    if (elem.name === 'manifest') {
      for (const attr of elem.attrs) {
        if (attr.name === 'package') {
          info.packageName = readStringAttrValue(attr, layout.strings);
        } else if (attr.resId === ATTR_RES_VERSION_CODE || attr.name === 'versionCode') {
          info.versionCode = readIntAttrValue(attr, layout.strings);
        } else if (attr.resId === ATTR_RES_VERSION_NAME || attr.name === 'versionName') {
          info.versionName = readStringAttrValue(attr, layout.strings);
        } else if (attr.resId === ATTR_RES_COMPILE_SDK || attr.name === 'compileSdkVersion') {
          info.compileSdkVersion = readIntAttrValue(attr, layout.strings);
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
    } else if (elem.name === 'application') {
      for (const attr of elem.attrs) {
        if (attr.resId === ATTR_RES_DEBUGGABLE || attr.name === 'debuggable') {
          info.hasDebuggableAttr = true;
          info.debuggable = readBoolAttrValue(attr, layout.strings);
        } else if (attr.resId === ATTR_RES_ALLOW_BACKUP || attr.name === 'allowBackup') {
          info.hasAllowBackupAttr = true;
          info.allowBackup = readBoolAttrValue(attr, layout.strings);
        } else if (attr.resId === ATTR_RES_LABEL || attr.name === 'label') {
          const val = readStringAttrValue(attr, layout.strings);
          if (val) info.appLabel = val;
        }
      }
    } else if (elem.name === 'uses-permission') {
      const nameAttr = elem.attrs.find((a) => a.resId === ATTR_RES_NAME || a.name === 'name');
      const pName = nameAttr ? readStringAttrValue(nameAttr, layout.strings) : undefined;
      if (pName) permissions.add(pName);
    } else if (
      elem.name === 'activity' ||
      elem.name === 'activity-alias' ||
      elem.name === 'service' ||
      elem.name === 'receiver' ||
      elem.name === 'provider'
    ) {
      const nameAttr = elem.attrs.find((a) => a.resId === ATTR_RES_NAME || a.name === 'name');
      const compName = nameAttr ? readStringAttrValue(nameAttr, layout.strings) : undefined;
      if (!compName) continue;
      const expAttr = elem.attrs.find((a) => a.resId === ATTR_RES_EXPORTED || a.name === 'exported');
      const exported = expAttr ? readBoolAttrValue(expAttr, layout.strings) : undefined;
      const entry = { name: compName, exported };
      if (elem.name === 'activity' || elem.name === 'activity-alias') activities.push(entry);
      else if (elem.name === 'service') services.push(entry);
      else if (elem.name === 'receiver') receivers.push(entry);
      else if (elem.name === 'provider') providers.push(entry);
    }
  }

  info.permissions = Array.from(permissions).sort();
  return info;
}

/**
 * Safe multi-field binary AndroidManifest.xml patcher.
 * 1) Removes requested <uses-permission> element pairs cleanly.
 * 2) Appends any new string values (versionName/packageName) to the end of the StringPool.
 * 3) Re-parses fresh offsets and writes integer/boolean/string attribute updates in-place.
 */
export function patchAndroidManifestFull(
  axmlBytes: Uint8Array,
  patch: ManifestPatchRequest
): PatchManifestFullResult {
  if (!isValidAxml(axmlBytes)) {
    return {
      bytes: axmlBytes,
      changed: false,
      changes: [],
      crc32: crc32(axmlBytes),
      reason: 'AndroidManifest.xml bukan format Android Binary XML (AXML) yang valid.',
    };
  }

  let working: Uint8Array = new Uint8Array(axmlBytes.length);
  working.set(axmlBytes);
  const changes: string[] = [];

  // Step 1: Remove <uses-permission> elements
  if (patch.removePermissions && patch.removePermissions.length > 0) {
    const res = removePermissionElements(working, new Set(patch.removePermissions));
    if (res.removed.length > 0) {
      working = res.bytes;
      changes.push(`Hapus ${res.removed.length} permission`);
    }
  }

  // Step 2: Check which string values need appending to the string pool
  const preLayout = parseAxmlLayout(working);
  if (!preLayout) {
    return {
      bytes: working,
      changed: changes.length > 0,
      changes,
      crc32: crc32(working),
    };
  }

  const stringsNeeded: string[] = [];
  if (typeof patch.versionName === 'string' && patch.versionName.length > 0) {
    stringsNeeded.push(patch.versionName);
  }
  if (typeof patch.packageName === 'string' && patch.packageName.length > 0) {
    stringsNeeded.push(patch.packageName);
  }

  const { bytes: withStrings, indexMap } = appendStringsToAxmlPool(working, stringsNeeded);
  working = withStrings;

  // Step 3: Re-parse fresh offsets and apply in-place attribute edits
  const layout = parseAxmlLayout(working);
  if (!layout) {
    return {
      bytes: working,
      changed: changes.length > 0,
      changes,
      crc32: crc32(working),
    };
  }
  const view = new DataView(working.buffer, working.byteOffset, working.byteLength);

  for (const elem of layout.elements) {
    if (elem.name === 'manifest') {
      for (const attr of elem.attrs) {
        if (attr.name === 'package' && typeof patch.packageName === 'string' && patch.packageName.trim()) {
          const cur = readStringAttrValue(attr, layout.strings);
          const next = patch.packageName.trim();
          const idx = indexMap.get(next);
          if (idx !== undefined && cur !== next) {
            writeStringAttr(view, attr.attrOffset, idx);
            changes.push(`package: ${cur ?? '-'} → ${next}`);
          }
        } else if (
          (attr.resId === ATTR_RES_VERSION_CODE || attr.name === 'versionCode') &&
          typeof patch.versionCode === 'number' &&
          Number.isFinite(patch.versionCode) &&
          patch.versionCode >= 1
        ) {
          const cur = readIntAttrValue(attr, layout.strings);
          const next = Math.floor(patch.versionCode);
          if (cur !== next) {
            writeIntAttr(view, attr.attrOffset, next);
            changes.push(`versionCode: ${cur ?? '-'} → ${next}`);
          }
        } else if (
          (attr.resId === ATTR_RES_VERSION_NAME || attr.name === 'versionName') &&
          typeof patch.versionName === 'string' &&
          patch.versionName.length > 0
        ) {
          const cur = readStringAttrValue(attr, layout.strings);
          const idx = indexMap.get(patch.versionName);
          if (idx !== undefined && cur !== patch.versionName) {
            writeStringAttr(view, attr.attrOffset, idx);
            changes.push(`versionName: ${cur ?? '-'} → ${patch.versionName}`);
          }
        } else if (
          (attr.resId === ATTR_RES_COMPILE_SDK || attr.name === 'compileSdkVersion') &&
          typeof patch.compileSdkVersion === 'number' &&
          Number.isFinite(patch.compileSdkVersion) &&
          patch.compileSdkVersion >= 1
        ) {
          const cur = readIntAttrValue(attr, layout.strings);
          const next = Math.floor(patch.compileSdkVersion);
          if (cur !== next) {
            writeIntAttr(view, attr.attrOffset, next);
            changes.push(`compileSdkVersion: ${cur ?? '-'} → ${next}`);
          }
        }
      }
    } else if (elem.name === 'uses-sdk') {
      for (const attr of elem.attrs) {
        if (
          (attr.resId === ATTR_RES_MIN_SDK || attr.name === 'minSdkVersion') &&
          typeof patch.minSdkVersion === 'number' &&
          Number.isFinite(patch.minSdkVersion) &&
          patch.minSdkVersion >= 1
        ) {
          const cur = readIntAttrValue(attr, layout.strings);
          const next = Math.floor(patch.minSdkVersion);
          if (cur !== next) {
            writeIntAttr(view, attr.attrOffset, next);
            changes.push(`minSdkVersion: ${cur ?? '-'} → ${next}`);
          }
        } else if (
          (attr.resId === ATTR_RES_TARGET_SDK || attr.name === 'targetSdkVersion') &&
          typeof patch.targetSdkVersion === 'number' &&
          Number.isFinite(patch.targetSdkVersion) &&
          patch.targetSdkVersion >= 1
        ) {
          const cur = readIntAttrValue(attr, layout.strings);
          const next = Math.floor(patch.targetSdkVersion);
          if (cur !== next) {
            writeIntAttr(view, attr.attrOffset, next);
            changes.push(`targetSdkVersion: ${cur ?? '-'} → ${next}`);
          }
        }
      }
    } else if (elem.name === 'application') {
      for (const attr of elem.attrs) {
        if (
          (attr.resId === ATTR_RES_DEBUGGABLE || attr.name === 'debuggable') &&
          typeof patch.debuggable === 'boolean'
        ) {
          const cur = readBoolAttrValue(attr, layout.strings);
          if (cur !== patch.debuggable) {
            writeBoolAttr(view, attr.attrOffset, patch.debuggable);
            changes.push(`debuggable: ${String(cur)} → ${String(patch.debuggable)}`);
          }
        } else if (
          (attr.resId === ATTR_RES_ALLOW_BACKUP || attr.name === 'allowBackup') &&
          typeof patch.allowBackup === 'boolean'
        ) {
          const cur = readBoolAttrValue(attr, layout.strings);
          if (cur !== patch.allowBackup) {
            writeBoolAttr(view, attr.attrOffset, patch.allowBackup);
            changes.push(`allowBackup: ${String(cur)} → ${String(patch.allowBackup)}`);
          }
        }
      }
    }
  }

  return {
    bytes: working,
    changed: changes.length > 0,
    changes,
    crc32: crc32(working),
  };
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
            writeIntAttr(view, attr.attrOffset, desiredTargetSdk);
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
            writeIntAttr(view, attr.attrOffset, desiredTargetSdk);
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
