import { LanguageMode } from '../types';
import { tr } from './i18n';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'update_available'
  | 'up_to_date'
  | 'no_release'
  | 'unconfigured'
  | 'error';

export interface ReleaseApkAsset {
  name: string;
  size: number;
  downloadUrl: string;
  downloadCount: number;
}

export interface UpdateCheckResult {
  status: UpdateStatus;
  repo: string;
  currentVersion: string;
  latestVersion: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
  htmlUrl: string | null;
  apkAsset: ReleaseApkAsset | null;
  checkedAt: number;
  errorMessage?: string;
}

export interface UpdateSettings {
  repo: string;
  autoCheck: boolean;
  dismissedTag: string;
  lastCheckedAt: number;
}

const STORAGE_SETTINGS_KEY = 'sigpack_update_settings_v1';
const STORAGE_CACHE_KEY = 'sigpack_update_cache_v1';
const AUTO_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

interface NativeVersionBridge {
  getAppVersionName?: () => string;
  getAppVersionCode?: () => number;
  openExternalUrl?: (url: string) => boolean;
}

function getNativeBridge(): NativeVersionBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { SigPackNative?: NativeVersionBridge };
  return win.SigPackNative ?? null;
}

function getEnvString(key: 'VITE_GITHUB_REPO' | 'VITE_APP_VERSION' | 'VITE_APP_VERSION_CODE'): string {
  try {
    const val = import.meta.env?.[key];
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Normalizes a GitHub repository input ("owner/repo" or "https://github.com/owner/repo").
 * Returns null if invalid.
 */
export function parseGitHubRepo(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') {
        return null;
      }
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length < 2) return null;
      candidate = `${parts[0]}/${parts[1]}`;
    } catch {
      return null;
    }
  }

  candidate = candidate.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  if (!REPO_PATTERN.test(candidate)) return null;
  const [owner, name] = candidate.split('/');
  if (owner === '.' || owner === '..' || name === '.' || name === '..') return null;
  return `${owner}/${name}`;
}

/**
 * Attempts to infer "owner/repo" when hosted directly on GitHub Pages (<owner>.github.io/<repo>/).
 */
export function detectRepoFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const host = window.location.hostname.toLowerCase();
    if (!host.endsWith('.github.io')) return null;
    const owner = host.slice(0, -'.github.io'.length);
    const segments = window.location.pathname.split('/').filter(Boolean);
    const repo = segments[0];
    if (!owner || !repo) return null;
    return parseGitHubRepo(`${owner}/${repo}`);
  } catch {
    return null;
  }
}

export function getDefaultGitHubRepo(): string {
  const fromEnv = parseGitHubRepo(getEnvString('VITE_GITHUB_REPO'));
  if (fromEnv) return fromEnv;
  const fromLocation = detectRepoFromLocation();
  if (fromLocation) return fromLocation;
  return '';
}

export function getCurrentAppVersion(): string {
  const native = getNativeBridge();
  try {
    const nativeVer = native?.getAppVersionName?.();
    if (nativeVer && nativeVer.trim()) {
      return normalizeVersionString(nativeVer.trim());
    }
  } catch {
    // ignore bridge errors
  }
  const fromEnv = getEnvString('VITE_APP_VERSION');
  if (fromEnv) return normalizeVersionString(fromEnv);
  return '1.0.0';
}

export function getCurrentAppVersionCode(): number {
  const native = getNativeBridge();
  try {
    const nativeCode = native?.getAppVersionCode?.();
    if (typeof nativeCode === 'number' && Number.isFinite(nativeCode) && nativeCode > 0) {
      return nativeCode;
    }
  } catch {
    // ignore bridge errors
  }
  const fromEnv = parseInt(getEnvString('VITE_APP_VERSION_CODE'), 10);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return 100;
}

export function normalizeVersionString(raw: string): string {
  return raw.trim().replace(/^v(?=\d)/i, '').trim();
}

export function formatVersionTag(raw: string | null | undefined): string {
  if (!raw) return 'v1.0.0';
  const clean = normalizeVersionString(raw);
  return clean ? `v${clean}` : 'v1.0.0';
}

interface ParsedSemver {
  parts: number[];
  prerelease: string | null;
}

function parseSemver(raw: string): ParsedSemver {
  const clean = normalizeVersionString(raw);
  const [core, ...preRest] = clean.split('-');
  const parts = core
    .split('.')
    .map((seg) => {
      const m = seg.match(/^\d+/);
      return m ? parseInt(m[0], 10) : 0;
    });
  while (parts.length < 3) parts.push(0);
  return {
    parts,
    prerelease: preRest.length > 0 ? preRest.join('-') : null,
  };
}

/**
 * Compares two version strings (e.g. "v1.0.12" vs "1.0.5").
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  const len = Math.max(pa.parts.length, pb.parts.length);
  for (let i = 0; i < len; i++) {
    const va = pa.parts[i] ?? 0;
    const vb = pb.parts[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  if (pa.prerelease === pb.prerelease) return 0;
  // Stable release is newer than prerelease with identical core version
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  return (pa.prerelease ?? '').localeCompare(pb.prerelease ?? '', undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

export function isSafeGitHubUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host === 'www.github.com' ||
      host === 'githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

export function loadUpdateSettings(): UpdateSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) {
      return {
        repo: '',
        autoCheck: true,
        dismissedTag: '',
        lastCheckedAt: 0,
      };
    }
    const parsed = JSON.parse(raw) as Partial<UpdateSettings>;
    return {
      repo: typeof parsed.repo === 'string' ? parsed.repo : '',
      autoCheck: typeof parsed.autoCheck === 'boolean' ? parsed.autoCheck : true,
      dismissedTag: typeof parsed.dismissedTag === 'string' ? parsed.dismissedTag : '',
      lastCheckedAt: typeof parsed.lastCheckedAt === 'number' ? parsed.lastCheckedAt : 0,
    };
  } catch {
    return {
      repo: '',
      autoCheck: true,
      dismissedTag: '',
      lastCheckedAt: 0,
    };
  }
}

export function saveUpdateSettings(settings: UpdateSettings): void {
  try {
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCachedUpdateResult(): UpdateCheckResult | null {
  try {
    const raw = localStorage.getItem(STORAGE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UpdateCheckResult;
    if (!parsed || typeof parsed.status !== 'string') return null;
    // Re-evaluate against current installed version so installing an update clears stale banners immediately
    const currentVersion = getCurrentAppVersion();
    if (parsed.latestVersion) {
      const cmp = compareVersions(parsed.latestVersion, currentVersion);
      return {
        ...parsed,
        currentVersion,
        status: cmp > 0 ? 'update_available' : 'up_to_date',
      };
    }
    return { ...parsed, currentVersion };
  } catch {
    return null;
  }
}

export function saveCachedUpdateResult(result: UpdateCheckResult): void {
  try {
    localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(result));
  } catch {
    // ignore storage quota errors
  }
}

export function getEffectiveGitHubRepo(settings: UpdateSettings): string {
  const custom = parseGitHubRepo(settings.repo);
  if (custom) return custom;
  return getDefaultGitHubRepo();
}

export function shouldAutoCheckForUpdate(settings: UpdateSettings): boolean {
  if (!settings.autoCheck) return false;
  if (!getEffectiveGitHubRepo(settings)) return false;
  return Date.now() - settings.lastCheckedAt >= AUTO_CHECK_INTERVAL_MS;
}

interface GitHubReleaseAssetRaw {
  name?: string;
  size?: number;
  browser_download_url?: string;
  download_count?: number;
}

interface GitHubReleaseRaw {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAssetRaw[];
}

function pickApkAsset(assets: GitHubReleaseAssetRaw[] | undefined): ReleaseApkAsset | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const apkAssets = assets.filter(
    (a) =>
      typeof a.name === 'string' &&
      a.name.toLowerCase().endsWith('.apk') &&
      isSafeGitHubUrl(a.browser_download_url)
  );
  if (apkAssets.length === 0) return null;
  const preferred =
    apkAssets.find((a) => a.name!.toLowerCase().includes('sigpack')) ?? apkAssets[0];
  return {
    name: preferred.name!,
    size: typeof preferred.size === 'number' ? preferred.size : 0,
    downloadUrl: preferred.browser_download_url!,
    downloadCount: typeof preferred.download_count === 'number' ? preferred.download_count : 0,
  };
}

export async function checkGitHubReleaseUpdate(
  rawRepo: string,
  lang: LanguageMode = 'id',
  signal?: AbortSignal
): Promise<UpdateCheckResult> {
  const currentVersion = getCurrentAppVersion();
  const checkedAt = Date.now();
  const repo = parseGitHubRepo(rawRepo);

  if (!repo) {
    return {
      status: 'unconfigured',
      repo: '',
      currentVersion,
      latestVersion: null,
      releaseName: null,
      releaseNotes: null,
      publishedAt: null,
      htmlUrl: null,
      apkAsset: null,
      checkedAt,
      errorMessage: tr(
        lang,
        'Repositori GitHub belum diatur. Masukkan format owner/nama-repo.',
        'GitHub repository is not configured. Enter owner/repo-name.'
      ),
    };
  }

  const endpoint = `https://api.github.com/repos/${repo}/releases/latest`;
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
      signal,
    });

    if (response.status === 404) {
      const result: UpdateCheckResult = {
        status: 'no_release',
        repo,
        currentVersion,
        latestVersion: null,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        htmlUrl: `https://github.com/${repo}/releases`,
        apkAsset: null,
        checkedAt,
        errorMessage: tr(
          lang,
          'Belum ada Release yang dipublikasikan pada repositori ini.',
          'No published Release was found in this repository yet.'
        ),
      };
      saveCachedUpdateResult(result);
      return result;
    }

    if (response.status === 403) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      return {
        status: 'error',
        repo,
        currentVersion,
        latestVersion: null,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        htmlUrl: `https://github.com/${repo}/releases`,
        apkAsset: null,
        checkedAt,
        errorMessage:
          remaining === '0'
            ? tr(
                lang,
                'Batas permintaan GitHub API sementara tercapai. Coba lagi beberapa saat.',
                'GitHub API rate limit reached temporarily. Please try again later.'
              )
            : tr(
                lang,
                'Akses ke GitHub Release ditolak. Pastikan repositori bersifat publik.',
                'Access to GitHub Releases was denied. Make sure the repository is public.'
              ),
      };
    }

    if (!response.ok) {
      return {
        status: 'error',
        repo,
        currentVersion,
        latestVersion: null,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        htmlUrl: `https://github.com/${repo}/releases`,
        apkAsset: null,
        checkedAt,
        errorMessage: tr(
          lang,
          `Gagal menghubungi GitHub (HTTP ${response.status}).`,
          `Failed to contact GitHub (HTTP ${response.status}).`
        ),
      };
    }

    const data = (await response.json()) as GitHubReleaseRaw;
    const rawTag = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
    if (!rawTag) {
      return {
        status: 'no_release',
        repo,
        currentVersion,
        latestVersion: null,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        htmlUrl: `https://github.com/${repo}/releases`,
        apkAsset: null,
        checkedAt,
      };
    }

    const latestVersion = normalizeVersionString(rawTag);
    const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
    const safeHtmlUrl = isSafeGitHubUrl(data.html_url)
      ? data.html_url!
      : `https://github.com/${repo}/releases/latest`;

    const result: UpdateCheckResult = {
      status: hasUpdate ? 'update_available' : 'up_to_date',
      repo,
      currentVersion,
      latestVersion,
      releaseName:
        typeof data.name === 'string' && data.name.trim() ? data.name.trim() : formatVersionTag(latestVersion),
      releaseNotes:
        typeof data.body === 'string' && data.body.trim() ? data.body.trim() : null,
      publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
      htmlUrl: safeHtmlUrl,
      apkAsset: pickApkAsset(data.assets),
      checkedAt,
    };

    saveCachedUpdateResult(result);
    return result;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      status: 'error',
      repo,
      currentVersion,
      latestVersion: null,
      releaseName: null,
      releaseNotes: null,
      publishedAt: null,
      htmlUrl: `https://github.com/${repo}/releases`,
      apkAsset: null,
      checkedAt,
      errorMessage: tr(
        lang,
        'Tidak dapat terhubung ke GitHub. Periksa koneksi internet Anda.',
        'Unable to connect to GitHub. Check your internet connection.'
      ),
    };
  }
}

/**
 * Triggers opening an external GitHub URL safely inside native Android APK via Intent.
 * On web, returns false so the caller's <a target="_blank" rel="noopener noreferrer"> navigates normally.
 */
export function tryOpenInNativeBrowser(url: string): boolean {
  if (!isSafeGitHubUrl(url)) return false;
  const native = getNativeBridge();
  if (!native?.openExternalUrl) return false;
  try {
    return Boolean(native.openExternalUrl(url));
  } catch {
    return false;
  }
}
