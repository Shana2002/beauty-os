import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { apkUrl, isNewer, parseUpdate, updateRepository } from '../apps/staff/update.ts'

// Public certificate fingerprint of the existing shared development APKs.
const signer = 'b6c644320cb8a4f4b2ec5c9d870b3635472e68e4392c94b1ac9394066fc8943d'
const lastManualBuild = { version: '1.1.2', versionCode: 6 }

export function releaseManifest(expo, badging, signing, apk) {
  const identity = `package: name='${expo.android.package}' versionCode='${expo.android.versionCode}' versionName='${expo.version}'`
  if (!badging.startsWith(identity)) throw Error('APK identity does not match app.json')
  const certs = [...signing.matchAll(/certificate SHA-256 digest: ([0-9a-f]+)/g)]
  if (!certs.length || certs.some(([, fingerprint]) => fingerprint !== signer))
    throw Error('APK must use the existing development signing certificate')
  const manifest = parseUpdate({
    package: expo.android.package,
    version: expo.version,
    versionCode: expo.android.versionCode,
    bytes: apk.length,
    sha256: createHash('sha256').update(apk).digest('hex'),
  })
  if (!isNewer(manifest, lastManualBuild)) throw Error('Increment Android version and versionCode')
  return manifest
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' })
const read = (path) => readFileSync(path, 'utf8')

function publish(update) {
  const tag = `v${update.version}`
  if (
    process.env.GITHUB_REPOSITORY !== updateRepository ||
    process.env.GITHUB_REF !== `refs/tags/${tag}`
  )
    throw Error('Unexpected release repository or tag')

  // A release created in GitHub's UI may already be "latest" with no APK yet.
  const releases = JSON.parse(
    gh('api', '--paginate', '--slurp', `repos/${updateRepository}/releases?per_page=100`),
  ).flat()
  const existing = releases.find((release) => release.tag_name === tag)
  const files = ['dist/app.apk', 'dist/app.apk.sha256', 'dist/update.json']
  if (existing) {
    if (existing.draft || existing.prerelease)
      throw Error('Refusing to promote a draft or prerelease')
    const assets = existing.assets.map((asset) => asset.name)
    if (files.every((file) => assets.includes(file.slice(5)))) {
      console.log(`${tag} is already published. Keeping the original files.`)
      return
    }
    if (files.some((file) => assets.includes(file.slice(5))))
      throw Error('Release has incomplete Android assets. Review before retrying.')
  }
  const previous = releases.find(
    (release) =>
      !release.draft &&
      !release.prerelease &&
      release.assets.some((asset) => asset.name === 'update.json'),
  )
  if (previous) {
    const manifest = gh(
      'release',
      'download',
      previous.tag_name,
      '--pattern',
      'update.json',
      '--output',
      '-',
    )
    if (!isNewer(update, parseUpdate(JSON.parse(manifest))))
      throw Error(`Both Android versions must increase from ${previous.tag_name}`)
  }

  if (existing) {
    gh('release', 'upload', tag, ...files.slice(0, 2))
    gh('release', 'upload', tag, files[2])
    gh('release', 'edit', tag, '--latest')
  } else {
    gh(
      'release',
      'create',
      tag,
      '--verify-tag',
      '--latest',
      '--title',
      `${JSON.parse(read('apps/staff/app.json')).expo.name} ${update.version} · Android development`,
      '--notes-file',
      'dist/RELEASE_NOTES.md',
      ...files,
    )
  }
  console.log(`Published ${apkUrl(update)}`)
}

if (import.meta.main) {
  if (process.argv.includes('--publish')) {
    publish(parseUpdate(JSON.parse(read('dist/update.json'))))
  } else {
    const manifest = releaseManifest(
      JSON.parse(read('apps/staff/app.json')).expo,
      read('dist/badging.txt'),
      read('dist/signer.txt'),
      readFileSync('dist/app.apk'),
    )
    writeFileSync('dist/update.json', JSON.stringify(manifest, null, 2) + '\n')
    writeFileSync('dist/app.apk.sha256', `${manifest.sha256}  app.apk\n`)
  }
}
