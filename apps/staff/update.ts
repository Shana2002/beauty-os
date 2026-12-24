// The build and the installed app must agree on one trusted download location.
export const updateRepository = 'Shana2002/flash-salon-app'
export const staffPackage = 'lk.flashsalon.staff'
const releases = `https://github.com/${updateRepository}/releases`
export const manifestUrl = `${releases}/latest/download/update.json`

export type Build = { version: string; versionCode: number }
export type Update = Build & { package: string; sha256: string; bytes: number }

export function parseUpdate(value: unknown): Update {
  const data = value as Partial<Update> | null
  if (
    data?.package !== staffPackage ||
    typeof data.version !== 'string' ||
    !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(data.version) ||
    typeof data.versionCode !== 'number' ||
    !Number.isInteger(data.versionCode) ||
    data.versionCode < 1 ||
    data.versionCode > 2100000000 ||
    typeof data.bytes !== 'number' ||
    !Number.isSafeInteger(data.bytes) ||
    data.bytes < 1 ||
    typeof data.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.sha256)
  )
    throw Error('Invalid Android update manifest')
  const { version, versionCode, bytes, sha256 } = data
  return { package: staffPackage, version, versionCode, bytes, sha256 }
}

export function isNewer(candidate: Build, installed: Build) {
  if (candidate.versionCode <= installed.versionCode) return false
  const next = candidate.version.split('.').map(Number)
  const current = installed.version.split('.').map(Number)
  const difference = next.findIndex((part, i) => part !== current[i])
  return difference >= 0 && next[difference] > current[difference]
}

export function apkUrl(update: Update) {
  return `${releases}/download/v${update.version}/app.apk`
}

export async function checkUpdate(installed: Build, signal: AbortSignal) {
  const response = await fetch(manifestUrl, { signal, headers: { 'Cache-Control': 'no-cache' } })
  if (!response.ok) throw Error('Update check failed')
  const latest = parseUpdate(await response.json())
  return isNewer(latest, installed) ? latest : undefined
}

type Apk = {
  size: number
  digest: (algorithm: 'SHA-256') => Promise<string>
  preview: (options: { mimeType: string }) => Promise<void>
}

export async function installUpdate(update: Update, file: Apk) {
  if (file.size !== update.bytes || (await file.digest('SHA-256')) !== update.sha256)
    throw Error('The downloaded APK did not match its release')
  // Expo hands Android a read-only content URI. Android verifies the signer
  // and requires the device owner to approve the package replacement.
  await file.preview({ mimeType: 'application/vnd.android.package-archive' })
}
