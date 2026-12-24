import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { releaseManifest } from '../scripts/android-release.mjs'
import { appName } from '../packages/shared/src/display.ts'
import {
  apkUrl,
  checkUpdate,
  installUpdate,
  isNewer,
  manifestUrl,
  parseUpdate,
} from '../apps/staff/update.ts'

const { expo } = JSON.parse(readFileSync('apps/staff/app.json', 'utf8'))
const badging = `package: name='lk.flashsalon.staff' versionCode='${expo.android.versionCode}' versionName='${expo.version}' platformBuildVersionCode='37'`
const signer =
  'V2 Signer: certificate SHA-256 digest: b6c644320cb8a4f4b2ec5c9d870b3635472e68e4392c94b1ac9394066fc8943d'
const apk = Buffer.from('test APK')
const update = releaseManifest(expo, badging, signer, apk)
const old = { version: '1.1.2', versionCode: 6 }

test('BeautyOS ships its launcher layers and splash artwork with the existing app identity', () => {
  assert.equal(appName, 'BeautyOS')
  assert.equal(expo.name, appName)
  assert.equal(expo.android.package, 'lk.flashsalon.staff')
  const { foregroundImage, backgroundImage, monochromeImage } = expo.android.adaptiveIcon
  const [, splash] = expo.plugins.find(([plugin]) => plugin === 'expo-splash-screen')
  assert.equal(splash.backgroundColor, '#211923')
  for (const path of [expo.icon, foregroundImage, backgroundImage, monochromeImage, splash.image]) {
    const png = readFileSync(`apps/staff/${path}`)
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.equal(png.readUInt32BE(16), 1024)
    assert.equal(png.readUInt32BE(20), 1024)
  }
})

test('release manifest matches the signed Android package and the direct GitHub asset', () => {
  assert.equal(update.bytes, apk.length)
  assert.equal(update.sha256, createHash('sha256').update(apk).digest('hex'))
  assert.ok(expo.android.permissions.includes('android.permission.REQUEST_INSTALL_PACKAGES'))
  assert.ok(readFileSync(`release-notes/${expo.version}.md`, 'utf8').trim())
  assert.equal(
    manifestUrl,
    'https://github.com/Shana2002/flash-salon-app/releases/latest/download/update.json',
  )
  const unexpected = { ...update, url: 'https://example.org/other.apk' }
  assert.equal(
    apkUrl(parseUpdate(unexpected)),
    `https://github.com/Shana2002/flash-salon-app/releases/download/v${expo.version}/app.apk`,
  )
  assert.throws(() => releaseManifest(expo, badging.replace('staff', 'other'), signer, apk))
  assert.throws(() => releaseManifest(expo, badging.replace('versionCode=', 'code='), signer, apk))
  assert.throws(() => releaseManifest(expo, badging, signer.replace('b6c6', 'b6c5'), apk))
  assert.throws(() => releaseManifest(expo, badging, '', apk))
})

test('only a newer display version AND a greater Android version code qualify', () => {
  assert.ok(isNewer(update, old))
  assert.ok(isNewer({ version: '1.10.0', versionCode: 9 }, { version: '1.9.9', versionCode: 8 }))
  assert.ok(!isNewer(old, old))
  assert.ok(!isNewer({ version: '1.1.1', versionCode: 8 }, old))
  assert.ok(!isNewer({ version: '2.0.0', versionCode: 6 }, old))
  assert.ok(!isNewer({ version: '2.0.0', versionCode: 5 }, old))
})

test('invalid paths, mismatched packages and incomplete release metadata are rejected', () => {
  for (const fields of [
    { version: '../app' },
    { version: '2.0.0-beta' },
    { version: '1.2' },
    { versionCode: '7' },
    { versionCode: -1 },
    { versionCode: 7.5 },
    { package: 'other.app' },
    { bytes: 0 },
    { sha256: 'abc' },
  ])
    assert.throws(() => parseUpdate({ ...update, ...fields }))
  assert.throws(() => parseUpdate(null))
})

test('the release check distinguishes up-to-date devices from network failures', async (t) => {
  const signal = new AbortController().signal
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, manifestUrl)
    assert.equal(options.signal, signal)
    return Response.json(update)
  })
  assert.deepEqual(await checkUpdate(old, signal), update)
  assert.equal(await checkUpdate(update, signal), undefined)
  request.mock.mockImplementation(async () => new Response(null, { status: 404 }))
  await assert.rejects(checkUpdate(old, signal))
  request.mock.mockImplementation(async () => {
    throw Error('offline')
  })
  await assert.rejects(checkUpdate(old, signal))
})

test('only a complete, checksum-verified file reaches the Android installer', async () => {
  const opened = []
  const file = {
    size: update.bytes,
    digest: async (algorithm) => {
      assert.equal(algorithm, 'SHA-256')
      return update.sha256
    },
    preview: async (options) => opened.push(options),
  }
  await assert.rejects(installUpdate(update, { ...file, size: 1 }))
  await assert.rejects(installUpdate(update, { ...file, digest: async () => '0'.repeat(64) }))
  assert.equal(opened.length, 0)
  await installUpdate(update, file)
  assert.deepEqual(opened, [{ mimeType: 'application/vnd.android.package-archive' }])
})
