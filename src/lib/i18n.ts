import { LanguageMode } from '../types';

const STORAGE_LANG_KEY = 'sigpack_lang_v1';

export function loadLanguageMode(): LanguageMode {
  try {
    const raw = localStorage.getItem(STORAGE_LANG_KEY);
    if (raw === 'id' || raw === 'en') return raw;
    return 'id';
  } catch {
    return 'id';
  }
}

export function saveLanguageMode(mode: LanguageMode): void {
  try {
    localStorage.setItem(STORAGE_LANG_KEY, mode);
  } catch {
    // ignore storage quota errors
  }
}

export function tr(lang: LanguageMode, idText: string, enText: string): string {
  return lang === 'en' ? enText : idText;
}
