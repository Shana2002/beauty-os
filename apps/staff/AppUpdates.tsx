import { useCallback, useEffect, useRef, useState } from 'react'
import { colors } from './theme'
import { Platform, AppState, Pressable, StyleSheet, Text, View } from 'react-native'
import { isRunningInExpoGo } from 'expo'
import { File, Paths } from 'expo-file-system'
import { Download } from 'lucide-react-native'
import { Action, s } from './Controls'
import { apkUrl, checkUpdate, installUpdate, type Update } from './update'

declare const process: { env: Record<string, string | undefined> }
const { name, version, android } = require('./app.json').expo
const installed = { version, versionCode: android.versionCode }
const enabled =
  !!process.env.EXPO_PUBLIC_API_ORIGIN &&
  Platform.OS === 'android' &&
  !isRunningInExpoGo() &&
  process.env.EXPO_PUBLIC_ENVIRONMENT === 'development'
const hour = 60 * 60 * 1000

export function useAppUpdates(disconnected: boolean, safe: boolean) {
  const idle = useRef(false)
  idle.current = safe
  const [update, setUpdate] = useState<Update>()
  const [dismissed, dismiss] = useState<number>()
  const [checking, setChecking] = useState(false)
  const [status, setStatus] = useState('')
  const [progress, setProgress] = useState<number>()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const nextCheck = useRef(0)
  const request = useRef<AbortController | null>(null)
  const download = useRef<AbortController | null>(null)

  const check = useCallback(async (manual = false) => {
    if (request.current || download.current || (!manual && Date.now() < nextCheck.current)) return
    const controller = new AbortController()
    request.current = controller
    const timeout = setTimeout(() => controller.abort(), 12000)
    setChecking(true)
    setStatus('')
    try {
      const latest = await checkUpdate(installed, controller.signal)
      nextCheck.current = Date.now() + 6 * hour
      setUpdate(latest)
      setReady(false)
      setError('')
      if (manual) {
        dismiss(undefined)
        if (!latest) setStatus('You have the latest version.')
      }
    } catch {
      // A release check must never block sign-in or offline work.
      nextCheck.current = Date.now() + hour / 4
      if (manual) setStatus('Could not check for updates. Try again later.')
    } finally {
      clearTimeout(timeout)
      request.current = null
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    if (!enabled || disconnected) return
    const foreground = () => {
      if (AppState.currentState === 'active') void check()
    }
    foreground()
    const interval = setInterval(foreground, hour / 4)
    const subscription = AppState.addEventListener('change', foreground)
    return () => {
      clearInterval(interval)
      subscription.remove()
    }
  }, [check, disconnected])

  useEffect(
    () => () => {
      request.current?.abort()
      download.current?.abort()
    },
    [],
  )

  async function start(target: Update) {
    if (request.current || download.current) return
    const controller = new AbortController()
    download.current = controller
    setProgress(0)
    setError('')
    try {
      const apk = new File(Paths.cache, 'beautyos-update.apk')
      if (!ready || !apk.exists || apk.size !== target.bytes) {
        await File.downloadFileAsync(apkUrl(target), apk, {
          idempotent: true,
          signal: controller.signal,
          onProgress: ({ bytesWritten }) =>
            setProgress(Math.min(99, Math.floor((bytesWritten / target.bytes) * 100))),
        })
      }
      if (controller.signal.aborted) return
      setProgress(100)
      if (idle.current && AppState.currentState === 'active') await installUpdate(target, apk)
      setReady(true)
    } catch {
      setReady(false)
      if (!controller.signal.aborted)
        setError(
          'Update failed. Check your connection and free space, then retry. Keep the app installed.',
        )
    } finally {
      download.current = null
      setProgress(undefined)
    }
  }

  if (!enabled || !safe) return {}
  const busy = progress !== undefined
  const notice = update && dismissed !== update.versionCode && (
    <View style={styles.notice}>
      <View style={styles.row}>
        <Download size={19} color={colors.plum} />
        <Text style={[s.name, s.grow]} accessibilityLiveRegion="polite">
          {busy
            ? progress === 100
              ? 'Verifying update…'
              : `Downloading · ${progress}%`
            : `Update available · ${update.version}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={styles.later}
          onPress={() => (busy ? download.current?.abort() : dismiss(update.versionCode))}
          disabled={progress === 100}
        >
          <Text style={s.accent}>{busy ? 'Cancel' : 'Later'}</Text>
        </Pressable>
        {!busy && (
          <Action
            title={ready ? 'Install' : error ? 'Retry' : 'Update'}
            disabled={checking || (disconnected && !ready)}
            onPress={() => void start(update)}
          />
        )}
      </View>
      {busy ? (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${progress}%` }]} />
        </View>
      ) : (
        <Text style={error ? s.warning : s.meta}>
          {error ||
            (disconnected && !ready
              ? 'Reconnect to download the update.'
              : ready
                ? `Allow installation from ${name} if prompted, then choose Update in Android.`
                : `${Math.ceil(update.bytes / 1048576)} MB · Save your work first. Choose Update in Android. No need to uninstall.`)}
        </Text>
      )}
    </View>
  )
  return {
    banner: notice,
    settings: (
      <View style={styles.settings}>
        <Text style={s.meta}>
          {name} {version}
        </Text>
        {notice ||
          (update ? (
            <Action
              subtle
              title={`Update to ${update.version}`}
              onPress={() => dismiss(undefined)}
            />
          ) : (
            <Action
              subtle
              title={checking ? 'Checking for updates…' : 'Check for updates'}
              disabled={checking || disconnected}
              onPress={() => void check(true)}
            />
          ))}
        {!!status && (
          <Text accessibilityLiveRegion="polite" style={s.meta}>
            {status}
          </Text>
        )}
      </View>
    ),
  }
}

const styles = StyleSheet.create({
  notice: {
    alignSelf: 'stretch',
    backgroundColor: colors.highlight,
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 5,
  },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.rose },
  fill: { height: 4, borderRadius: 2, backgroundColor: colors.plum },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  later: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 6 },
  settings: { alignItems: 'center', marginTop: 18, gap: 6, width: '100%', maxWidth: 520 },
})
