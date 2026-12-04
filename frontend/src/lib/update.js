// Update check — compares the installed version (__APP_VERSION__) against
// the latest release on GitHub and optionally downloads + installs the APK.
//
// The GitHub releases API is public, so no token is needed (60 requests an hour per address,
// and the check runs once per app session). GitHub is Olympus's home since v1.4.0; the GitLab
// mirror stopped getting releases, so a phone that asked it saw no update.
// On Android (Capacitor) the APK is downloaded natively into the cache directory (an APK with
// the animations is ~300 MB: read into the WebView's memory it ran phones out of it, and
// github.com's download redirect has no CORS headers for a WebView fetch anyway), checked
// against its SHA-256 by the native Install plugin and handed to the system installer.

import { MOBILE } from './mobile.js'
import * as INFO from './app-info.js'

// The releases of UPDATE_REPO (lib/app-info.js). None set, no check at all.
// Telos: its own release by tag (UPDATE_TAG), never the repository's latest, which is Olympus's.
const REPO = INFO.UPDATE_REPO
const TAG = INFO.UPDATE_TAG || ''
const LATEST_URL = !REPO ? '' : TAG ? `https://api.github.com/repos/${REPO}/releases/tags/${TAG}` : `https://api.github.com/repos/${REPO}/releases/latest`
export const RELEASES_PAGE = !REPO ? '' : TAG ? `https://github.com/${REPO}/releases/tag/${TAG}` : `https://github.com/${REPO}/releases/latest`
export const UPDATES_ON = !!REPO

/**
 * Compares two semver strings (e.g. "1.2.11" vs "1.3.0").
 * Returns  1 if a > b, -1 if a < b, 0 if equal.
 *
 * Build metadata is dropped first. A version that says which build it came from carries it as
 * semver build metadata ("1.3.8+2026-09-18.2"), and splitting that on "." makes the patch NaN —
 * which read as 0, so a release tagged that way compared as 1.3.0 and a real update went
 * unnoticed. Semver says the metadata plays no part in precedence, so "1.3.7+anything" and
 * "1.3.7" are the same version here. Dropped on both operands, so it holds whichever side
 * carries it.
 */
function compareSemver(a, b) {
  const pa = a.replace(/^v/, '').split('+')[0].split('.').map(Number)
  const pb = b.replace(/^v/, '').split('+')[0].split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff > 0) return 1
    if (diff < 0) return -1
  }
  return 0
}

/**
 * Checks GitHub for a newer version. `releases/latest` is the newest release that is neither a
 * draft nor a pre-release, so a beta never offers itself as an update.
 * Returns { hasUpdate, latestVersion, apkUrl, hashUrl } or throws on network failure.
 *   - hasUpdate: true if the latest release tag is newer than the running build
 *   - latestVersion: the semver string of the latest release (without "v" prefix)
 *   - apkUrl: direct download URL of the first .apk asset, or null
 *   - hashUrl: direct download URL of the .apk.sha256 hash file, or null
 */
// The answer is kept for a while: Settings is opened often, and GitHub does not need to hear
// about it every time. Only for a while, though: Android keeps the app alive in the background
// for days, and an answer kept for the whole life of the process said "no update" long after a
// new build was out. A failure is not kept; `fresh` (the Check for updates button) asks again.
export const UPDATE_CHECK_TTL_MS = 10 * 60 * 1000
let cached = null
export function resetUpdateCheck() { cached = null }
export async function checkForUpdate({ fresh = false } = {}) {
  if (fresh || !cached || Date.now() - cached.at > UPDATE_CHECK_TTL_MS) {
    const entry = { at: Date.now(), promise: fetchLatest().catch(e => { if (cached === entry) cached = null; throw e }) }
    cached = entry
  }
  return cached.promise
}
/** The build this app was built as (the "+57" of __APP_VERSION__), 0 when it does not say. */
export const runningBuild = () => Number(String(__APP_VERSION__).split('+')[1]) || 0

/** The build number a release states ("Build 57"), or null. */
export function buildOf(text) {
  const m = /\bbuild\s+#?(\d+)\b/i.exec(String(text || ''))
  return m ? Number(m[1]) : null
}
async function fetchLatest() {
  if (!REPO) return { hasUpdate: false, latestVersion: __APP_VERSION__, apkUrl: null, hashUrl: null }
  const res = await fetch(LATEST_URL, { headers: { Accept: 'application/vnd.github+json' } })
  // 404: the repository has no published release yet
  if (res.status === 404) return { hasUpdate: false, latestVersion: __APP_VERSION__, apkUrl: null, hashUrl: null }
  if (!res.ok) throw new Error(`GitHub API ${res.status}`)
  const latest = await res.json()
  const assets0 = latest.assets || []
  // Olympus: one release, "android", rebuilt on every push to main, its notes saying the build
  // number ("Build 57", .github/workflows/android-apk.yml); the app knows its own from
  // __APP_VERSION__ ("1.4.1+57"). A newer build is the update, whatever the version says.
  const remoteBuild = buildOf(latest.body) ?? buildOf(latest.name)
  if (latest.tag_name === 'android' || (TAG && latest.tag_name === TAG) || remoteBuild != null) {
    const mine = runningBuild()
    const apk0 = assets0.find(a => /\.apk$/i.test(a.name))
    const hash0 = assets0.find(a => /\.apk\.sha256$/i.test(a.name))
    return {
      hasUpdate: remoteBuild != null && remoteBuild > mine,
      latestVersion: String(__APP_VERSION__).split('+')[0] + (remoteBuild != null ? '+' + remoteBuild : ''),
      build: remoteBuild,
      apkUrl: apk0?.browser_download_url || null,
      hashUrl: hash0?.browser_download_url || null,
      hash: hashOf(apk0, latest.body),
    }
  }
  const latestVersion = String(latest.tag_name || '').replace(/^v/, '')
  if (!latestVersion) return { hasUpdate: false, latestVersion: __APP_VERSION__, apkUrl: null, hashUrl: null }
  const hasUpdate = compareSemver(latestVersion, __APP_VERSION__) > 0
  const assets = latest.assets || []
  const apk = assets.find(a => /\.apk$/i.test(a.name))
  const hash = assets.find(a => /\.apk\.sha256$/i.test(a.name))
  return { hasUpdate, latestVersion, apkUrl: apk?.browser_download_url || null, hashUrl: hash?.browser_download_url || null, hash: hashOf(apk, latest.body) }
}

/**
 * The APK's SHA-256 as the release itself states it: GitHub puts it on every asset ("digest":
 * "sha256:..."), and the release notes can carry it too ("SHA-256 <64 hex>"). Known from the one
 * request that found the update, so the app does not have to download a file to learn it. Null
 * when the release says nothing.
 */
export function hashOf(asset, notes) {
  const fromAsset = /^sha256:([0-9a-f]{64})$/i.exec(String(asset?.digest || ''))
  if (fromAsset) return fromAsset[1].toLowerCase()
  const fromNotes = /\bsha-?256\W+([0-9a-f]{64})\b/i.exec(String(notes || ''))
  return fromNotes ? fromNotes[1].toLowerCase() : null
}

/** Rejects with `message` if `promise` has not settled in `ms`. A native call that never answers must not leave a button spinning for ever. */
export function withTimeout(promise, ms, message) {
  let timer
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms) })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

/** The checksum to verify the APK against: the one the release already stated, else the .sha256 file. */
export async function checksumOf(info) {
  if (info?.hash) return info.hash
  return withTimeout(fetchChecksum(info?.hashUrl), 15000, 'the checksum did not download')
}

/**
 * The SHA-256 the release publishes next to its APK, as 64 hex characters, or null. In the app it
 * comes down natively like the APK itself (github.com answers a WebView fetch without CORS).
 */
export async function fetchChecksum(hashUrl) {
  if (!hashUrl) return null
  let text
  if (MOBILE) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    await Filesystem.downloadFile({ url: hashUrl, path: 'opengym-update.apk.sha256', directory: Directory.Cache })
    text = (await Filesystem.readFile({ path: 'opengym-update.apk.sha256', directory: Directory.Cache, encoding: Encoding.UTF8 })).data
  } else {
    const res = await fetch(hashUrl)
    if (!res.ok) return null
    text = await res.text()
  }
  const hex = String(text).trim().split(/\s/)[0]
  return /^[0-9a-f]{64}$/i.test(hex) ? hex.toLowerCase() : null
}

/**
 * Computes the SHA-256 hash of an ArrayBuffer using the Web Crypto API.
 * Returns the hex-encoded digest string.
 */
export async function sha256(buffer) {
  const hash = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Downloads the APK from `url` into the cache directory, natively and straight to disk, and
 * hands it to the Install plugin, which checks it against `expectedHash` before the installer
 * opens. Only works on the MOBILE (Capacitor) build with Android.
 *
 * @param {string} url - Direct download URL for the APK
 * @param {string} expectedHash - Expected SHA-256 hex string (from the .sha256 asset)
 * @param {function|null} onProgress - Called with (received, total) bytes during download, or null
 */
export async function downloadAndInstall(url, expectedHash, onProgress = null) {
  if (!MOBILE) {
    window.open(RELEASES_PAGE, '_blank', 'noopener')
    return
  }
  if (!/^[0-9a-f]{64}$/i.test(expectedHash || '')) throw new Error('no checksum to verify the download against')
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const fileName = 'opengym-update.apk'
  const listener = onProgress
    ? await Filesystem.addListener('progress', p => onProgress(p.bytes, p.contentLength))
    : null
  try {
    await Filesystem.downloadFile({ url, path: fileName, directory: Directory.Cache, progress: !!onProgress })
  } finally {
    await listener?.remove()
  }
  // The Install plugin streams the file through SHA-256 natively (300 MB never enter the
  // WebView) and refuses a mismatch before the installer opens.
  const { registerPlugin } = await import('@capacitor/core')
  const Install = registerPlugin('Install')
  await Install.installApk({ fileName, sha256: expectedHash.toLowerCase() })
}
