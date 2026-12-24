import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as SecureStore from 'expo-secure-store'
import {
  apiOrigin,
  publicError,
  selector,
  validateShop,
  ConnectionError,
  type Shop,
} from '@beautyos/shared'
import { readBinding, verify, type Activation } from './binding'
import { colors } from './theme'
declare const process: { env: Record<string, string | undefined> }
const stage =
  __DEV__ && !process.env.EXPO_PUBLIC_API_ORIGIN
    ? 'local'
    : (process.env.EXPO_PUBLIC_ENVIRONMENT ?? 'unconfigured')
const key = 'beautyos.active.' + stage
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const Current = createContext<Shop | null>(null)
export function useShop() {
  return useContext(Current)!
}
class Rejected extends Error {}
async function lookup(code: string, signal: AbortSignal) {
  const parsed = selector.safeParse(code)
  if (!parsed.success) throw new Rejected(publicError(400))
  const origin = apiOrigin(
    process.env.EXPO_PUBLIC_API_ORIGIN ?? (stage === 'local' ? 'http://127.0.0.1:5173' : undefined),
    stage,
  )
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, 9000)
  if (signal.aborted) abort()
  signal.addEventListener('abort', abort)
  try {
    const res = await fetch(origin + '/api/mobile/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: parsed.data }),
      signal: controller.signal,
      redirect: 'error',
    }).catch(() => {
      throw new ConnectionError()
    })
    if (res.status >= 500 || res.status === 429) throw new ConnectionError()
    if (!res.ok) throw new Rejected(publicError(res.status))
    return { code: parsed.data, shop: validateShop(await res.json(), stage) }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
export type ActiveProps = {
  shop: Shop
  recheck: (signal: AbortSignal) => Promise<void>
  switchShop: () => void
}
export function ActivationGate({ children }: { children: (props: ActiveProps) => ReactNode }) {
  const [active, activate] = useState<Activation>()
  const current = useRef<Activation | undefined>(undefined)
  current.current = active
  const [candidate, select] = useState<Activation>()
  const [code, enter] = useState('')
  const [busy, wait] = useState(true)
  const [error, say] = useState('')
  const [locked, lock] = useState(false)
  const [permission, request] = useCameraPermissions()
  const [scan, camera] = useState(false)
  const [attempt, retry] = useState(0)
  const controller = useRef(new AbortController())
  const running = useRef(false)
  function save(value: Activation) {
    SecureStore.setItem(key, JSON.stringify(value), options)
    activate(value)
    select(undefined)
    enter('')
    say('')
  }
  useEffect(() => {
    const c = new AbortController()
    controller.current = c
    async function start() {
      wait(true)
      lock(false)
      say('')
      try {
        const raw = SecureStore.getItem(key)
        if (!raw) return
        const old = readBinding(raw, stage)
        try {
          const next = await lookup(old.code, c.signal)
          if (!c.signal.aborted) save(verify(old, next.shop))
        } catch (e) {
          if (e instanceof ConnectionError && !c.signal.aborted) activate(old)
          else throw e
        }
      } catch (e) {
        if (!c.signal.aborted) {
          lock(true)
          say(
            e instanceof Rejected
              ? e.message
              : 'Cannot verify the saved shop. Contact the owner. Saved work stays on this device.',
          )
        }
      } finally {
        if (!c.signal.aborted) wait(false)
      }
    }
    void start()
    return () => c.abort()
  }, [attempt])
  async function resolve(value: string) {
    if (running.current) return
    running.current = true
    wait(true)
    say('')
    camera(false)
    try {
      select(await lookup(value, controller.current.signal))
    } catch (e) {
      say(
        e instanceof Rejected
          ? e.message
          : 'Connect to the BeautyOS directory and retry. Check the API environment.',
      )
    } finally {
      wait(false)
      running.current = false
    }
  }
  if (active)
    return (
      <Current.Provider value={active.shop}>
        {children({
          shop: active.shop,
          async recheck(signal) {
            const { shop } = await lookup(active.code, signal)
            if (signal.aborted || !current.current) throw new ConnectionError()
            const next = verify(current.current, shop)
            if (next.shop.configVersion > current.current.shop.configVersion) save(next)
          },
          switchShop() {
            try {
              SecureStore.setItem(key, '', options)
              activate(undefined)
            } catch {
              Alert.alert('Could not switch shops.')
            }
          },
        })}
      </Current.Provider>
    )
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        flexGrow: 1,
        backgroundColor: colors.ivory,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 430,
          backgroundColor: 'white',
          borderRadius: 22,
          padding: 28,
          gap: 16,
        }}
      >
        <Image
          source={require('./assets/icon.png')}
          style={{ width: 62, height: 62, borderRadius: 14 }}
        />
        <Text
          style={{ fontFamily: 'Manrope', fontWeight: '700', fontSize: 28, color: colors.plum }}
        >
          BeautyOS
        </Text>
        {busy ? (
          <Text>Checking shop…</Text>
        ) : locked ? (
          <Pressable onPress={() => retry(attempt + 1)}>
            <Text>Retry verification</Text>
          </Pressable>
        ) : candidate ? (
          <>
            <Text style={{ fontSize: 20 }}>{candidate.shop.displayName}</Text>
            <Text>Confirm this is your shop before signing in.</Text>
            <Pressable
              onPress={() => {
                try {
                  save(candidate)
                } catch {
                  say('Could not save this shop securely.')
                }
              }}
            >
              <Text style={{ fontWeight: '600', color: colors.accent }}>Confirm shop</Text>
            </Pressable>
            <Pressable onPress={() => select(undefined)}>
              <Text>Use another code</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text>Enter the shop code provided by your owner.</Text>
            <TextInput
              accessibilityLabel="Shop code"
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="Shop code"
              style={{ borderColor: colors.outline, borderWidth: 1, borderRadius: 10, padding: 14 }}
              maxLength={64}
              value={code}
              onChangeText={enter}
              onSubmitEditing={() => resolve(code)}
            />
            <Pressable
              onPress={() => resolve(code)}
              style={{ backgroundColor: colors.plum, borderRadius: 10, padding: 16 }}
            >
              <Text style={{ color: 'white', textAlign: 'center' }}>Find shop</Text>
            </Pressable>
            {scan && permission?.granted && (
              <CameraView
                style={{ height: 225 }}
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={(result) => resolve(result.data)}
              />
            )}
            <Pressable
              onPress={async () => {
                try {
                  if (scan) camera(false)
                  else if (permission?.granted || (await request()).granted) camera(true)
                  else say('Camera unavailable. Enter the code above.')
                } catch {
                  say('Enter your code manually.')
                }
              }}
            >
              <Text style={{ textAlign: 'center', color: colors.accent }}>
                {scan ? 'Close camera' : 'Scan QR code'}
              </Text>
            </Pressable>
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              Upgrading an existing register? Use the original shop code. Unverified earlier sales
              stay on the device. Contact the owner before clearing storage.
            </Text>
          </>
        )}
        {!!error && (
          <Text accessibilityLiveRegion="polite" style={{ color: '#902749' }}>
            {error}
          </Text>
        )}
      </View>
    </ScrollView>
  )
}
