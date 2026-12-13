import { useEffect, useRef, useState } from 'react'
import {
  AppState,
  Alert,
  Image,
  Modal,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import {
  connect,
  endSession,
  idleMs,
  initials,
  readAccess,
  signIn,
  timeLabel,
  type Member,
  type Customer,
  type BillCustomer,
  type Client,
  type DraftLine,
} from '@flash/shared'
import { ReceiptText, CalendarDays, Users, Wallet, Banknote } from 'lucide-react-native'
import { Avatar, u } from './Layout'
import { maskMobile } from '@flash/shared'
import { Cash, NewBill } from './Till'
import { TodaySales } from './Payment'
import { Calendar } from './Calendar'
import { Customers } from './Customers'
import { Expenses } from './Expenses'
import { useNetworkState } from 'expo-network'
import { ConnectionError } from '@flash/shared'

declare const process: { env: Record<string, string | undefined> }
const menu = ['New bill', 'Today', 'Customers', 'Expenses', 'Cash']
const logo = require('./assets/flash-salon.png')

function DeveloperCredit() {
  return (
    <Text style={s.credit}>
      Developed by <Text style={s.developer}>bytelooptechnologies.com</Text>
    </Text>
  )
}

function createStaffClient() {
  try {
    return connect(
      process.env.EXPO_PUBLIC_SUPABASE_URL!,
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      process.env.EXPO_PUBLIC_ENVIRONMENT!,
    )
  } catch {
    return null
  }
}
export default function App() {
  const [attempt, reset] = useState({ id: 0, note: '' })
  return (
    <Session
      key={attempt.id}
      notice={attempt.note}
      close={(note) => reset({ id: attempt.id + 1, note })}
    />
  )
}

function Session({ notice, close }: { notice: string; close: (note: string) => void }) {
  const network = useNetworkState()
  const [unreachable, markOffline] = useState(false)
  const offline =
    unreachable || network.isConnected === false || network.isInternetReachable === false
  const wide = useWindowDimensions().width >= 760
  const [client] = useState<Client | null>(createStaffClient)
  const [account, setAccount] = useState<Member>()
  const [screen, select] = useState('Today')
  const [draft, update] = useState<DraftLine[]>([])
  const [customer, link] = useState<BillCustomer>()
  const [booking, book] = useState<Customer>()
  const [billKey, resetBill] = useState(0)
  const hasDraft = !!draft.length || !!customer
  const occupied = useRef(false)
  occupied.current = hasDraft
  function openBill(next: { customer: BillCustomer; lines: DraftLine[] }) {
    if (occupied.current) {
      Alert.alert('Bill already open', 'Finish or clear the current bill first.')
      return
    }
    link(next.customer)
    update(next.lines)
    resetBill((k) => k + 1)
    select('New bill')
  }
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, say] = useState(notice)
  const [covered, cover] = useState(false)
  const last = useRef(Date.now())
  const closed = useRef(false)
  function leave(note = '') {
    if (closed.current) return
    closed.current = true
    close(note)
    if (client) void endSession(client).catch(() => {})
  }
  async function submit() {
    if (!client || busy) return
    say('')
    setBusy(true)
    try {
      const member = await signIn(client, email, password)
      if (member.role !== 'staff') return leave('Administrators sign in on the web.')
      setEmail('')
      setPassword('')
      last.current = Date.now()
      setAccount(member)
    } catch {
      leave('Sign-in failed. Check your details and access.')
    } finally {
      setBusy(false)
    }
  }
  const expired = () => Date.now() - last.current >= idleMs
  function touch() {
    if (account && expired()) return leave('Locked after inactivity. Sign in again.')
    last.current = Date.now()
  }
  useEffect(() => {
    if (!client || !account) return
    let active = true
    let checking = false
    async function check() {
      if (!client || checking || closed.current) return
      checking = true
      try {
        const current = await readAccess(client)
        if (!active) return
        if (current.role !== 'staff' || current.id !== account?.id) throw Error()
        markOffline(false)
        if (AppState.currentState === 'active') cover(false)
      } catch (error) {
        if (!active) return
        if (error instanceof ConnectionError) {
          markOffline(true)
          return
        }
        leave('Session ended. Sign in again.')
      } finally {
        checking = false
      }
    }
    void check()
    const timer = setInterval(() => {
      if (expired()) leave('Locked after inactivity. Sign in again.')
    }, 1000)
    const refresh = setInterval(() => {
      if (AppState.currentState === 'active') void check()
    }, 30000)
    const subscription = AppState.addEventListener('change', (state) => {
      cover(true)
      if (state === 'active') {
        if (expired()) leave('Locked after inactivity. Sign in again.')
        else void check()
      }
    })
    return () => {
      active = false
      clearInterval(timer)
      clearInterval(refresh)
      subscription.remove()
    }
  }, [account, client, network.isConnected, network.isInternetReachable])
  const [profile, toggle] = useState(false)
  const nav = (
    <View style={wide ? s.rail : s.tabs}>
      {wide && (
        <View style={s.railBrand}>
          <Image source={logo} style={s.railIcon} accessible={false} />
          <Text style={s.logo}>FLASH</Text>
        </View>
      )}
      {menu.map((label, i) => {
        const Icon = [ReceiptText, CalendarDays, Users, Wallet, Banknote][i]
        const active = screen === label
        return (
          <Pressable
            key={label}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => select(label)}
            style={s.tab}
          >
            <View
              style={[
                { paddingHorizontal: 16, paddingVertical: 6, borderRadius: 24 },
                active && s.focus,
              ]}
            >
              <Icon size={21} color={active ? '#381c2e' : wide ? '#f7dce9' : '#70616b'} />
            </View>
            <Text style={[s.link, wide && s.light, active && !wide && s.chosen]}>{label}</Text>
          </Pressable>
        )
      })}
      {wide && account && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Account and receipts"
          onPress={() => toggle(true)}
          style={{ marginTop: 'auto', alignItems: 'center', gap: 6 }}
        >
          <Avatar name={account.name} />
          <Text numberOfLines={1} style={[s.link, s.light]}>
            {account.name.split(' ')[0]}
          </Text>
        </Pressable>
      )}
    </View>
  )
  return (
    <KeyboardAvoidingView behavior="height" style={s.root} onTouchStart={touch}>
      <StatusBar barStyle="dark-content" />
      {covered && (
        <View style={s.center}>
          <Text>{offline ? 'Reconnect to verify access.' : 'Checking access…'}</Text>
        </View>
      )}
      {account && offline && !covered && (
        <Text style={s.feedback}>Offline · Draft kept in memory. Reconnect to post.</Text>
      )}
      {!account ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.center}>
          <View style={s.card}>
            <View style={s.brandRow}>
              <Image source={logo} style={s.signInIcon} accessible={false} />
              <View style={s.full}>
                <Text style={s.brand}>FLASH</Text>
                <Text style={s.muted}>Salon Studio · Kochchikade</Text>
              </View>
            </View>
            <Text style={s.h1}>Staff sign in</Text>
            <Text style={s.label}>Email</Text>
            <TextInput
              accessibilityLabel="Email"
              style={s.field}
              autoCapitalize="none"
              keyboardType="email-address"
              autoCorrect={false}
              value={email}
              onChangeText={setEmail}
              autoComplete="off"
            />
            <Text style={s.label}>Password</Text>
            <TextInput
              accessibilityLabel="Password"
              style={s.field}
              secureTextEntry
              autoComplete="off"
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={submit}
            />
            {(!client || message) && (
              <Text accessibilityLiveRegion="polite" style={s.feedback}>
                {!client
                  ? 'Configure the staff environment and Supabase publishable key.'
                  : message}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={!client || busy || !email || !password}
              onPress={submit}
              style={[s.primary, (!client || busy || !email || !password) && s.dim]}
            >
              <Text style={s.white}>{busy ? 'Signing in…' : 'Sign in'}</Text>
            </Pressable>
          </View>
          <DeveloperCredit />
        </ScrollView>
      ) : (
        <View style={[s.full, wide && s.horizontal, covered && { display: 'none' }]}>
          {wide && nav}
          <View style={screen === 'New bill' ? s.full : { display: 'none' }}>
            <NewBill
              key={billKey}
              chooseCustomer={link}
              customer={customer}
              unlink={() => link(undefined)}
              client={client!}
              offline={offline}
              account={account}
              wide={wide}
              lines={draft}
              update={update}
            />
          </View>
          <View style={screen === 'Expenses' ? s.full : { display: 'none' }}>
            <Expenses client={client!} offline={offline} visible={screen === 'Expenses'} />
          </View>
          {screen === 'Customers' ? (
            <Customers
              client={client!}
              offline={offline}
              onBook={(c) => {
                book(c)
                select('Today')
              }}
              onBill={(c) =>
                openBill({
                  customer: { name: c.name, customer_id: c.id, mobile_hint: maskMobile(c.mobile) },
                  lines: [],
                })
              }
            />
          ) : screen === 'New bill' || screen === 'Expenses' ? null : screen === 'Cash' ? (
            <Cash client={client!} offline={offline} />
          ) : (
            <Calendar
              profile={() => toggle(true)}
              account={account.name}
              client={client!}
              offline={offline}
              hasDraft={hasDraft}
              initial={booking}
              consumed={() => book(undefined)}
              openBill={openBill}
            />
          )}
          <Modal
            visible={profile && !covered}
            animationType="slide"
            onRequestClose={() => toggle(false)}
          >
            <ScrollView contentContainerStyle={s.body}>
              <View style={u.inline}>
                <Text style={[s.h1, s.full]}>Account</Text>
                <Pressable style={s.tab} onPress={() => toggle(false)}>
                  <Text style={s.chosen}>Close</Text>
                </Pressable>
              </View>
              <View style={s.panel}>
                <View style={s.identity}>
                  <Text style={s.initials}>{initials(account.name)}</Text>
                  <View style={s.full}>
                    <Text style={s.name}>{account.name}</Text>
                    <Text style={s.muted}>{account.job}</Text>
                  </View>
                </View>
                <Text style={s.label}>Typical shift</Text>
                <Text style={s.name}>
                  {timeLabel(account.start)} – {timeLabel(account.end)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => leave('Sign in with your own account.')}
                  style={s.primary}
                >
                  <Text style={s.white}>Switch account</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => leave()} style={s.tab}>
                  <Text style={s.chosen}>Sign out</Text>
                </Pressable>
              </View>
              <TodaySales client={client!} offline={offline} />
              <DeveloperCredit />
            </ScrollView>
          </Modal>
          {!wide && nav}
        </View>
      )}
    </KeyboardAvoidingView>
  )
}
const s = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#faf7f7',
    paddingTop: StatusBar.currentHeight ?? 28,
    paddingBottom: 32,
  },
  full: { flex: 1 },
  actions: { maxWidth: 520 },
  horizontal: { flexDirection: 'row' },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  card: {
    maxWidth: 440,
    width: '100%',
    backgroundColor: 'white',
    padding: 24,
    borderRadius: 20,
    borderColor: '#eee3e8',
    borderWidth: 1,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  signInIcon: { width: 60, height: 60, borderRadius: 16 },
  brand: { color: '#521a38', fontWeight: '800', letterSpacing: 3, fontSize: 23, marginBottom: 4 },
  credit: { color: '#71636e', textAlign: 'center', fontSize: 13, lineHeight: 20, marginTop: 20 },
  developer: { color: '#7c2549', fontWeight: '600' },
  muted: { color: '#71636e', fontSize: 14 },
  h1: { color: '#291c29', fontSize: 30, fontWeight: '700', marginTop: 18, marginBottom: 12 },
  label: { fontSize: 15, fontWeight: '600', color: '#342331', marginTop: 16, marginBottom: 8 },
  field: {
    fontSize: 16,
    color: '#281d27',
    borderWidth: 1,
    borderColor: '#dacfd5',
    borderRadius: 12,
    paddingHorizontal: 16,
    minHeight: 52,
  },
  feedback: { marginTop: 12, color: '#902749' },
  primary: {
    backgroundColor: '#7c2549',
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    marginTop: 24,
  },
  dim: { opacity: 0.55 },
  white: { color: 'white', fontSize: 16, fontWeight: '700' },
  body: { padding: 24 },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingBottom: 18,
    borderBottomWidth: 1,
    borderColor: '#ede4e9',
  },
  name: { fontSize: 18, color: '#301f2f', fontWeight: '600' },
  initials: {
    fontWeight: 'bold',
    backgroundColor: '#f9e6ee',
    color: '#7c2549',
    borderRadius: 26,
    padding: 14,
    fontSize: 18,
  },
  panel: {
    backgroundColor: 'white',
    maxWidth: 520,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#eee4ea',
    padding: 20,
    marginTop: 12,
  },
  tabs: { backgroundColor: 'white', flexDirection: 'row', paddingVertical: 8 },
  rail: { width: 100, backgroundColor: '#351a2e', padding: 10, gap: 8 },
  railBrand: { alignItems: 'center', gap: 5, marginVertical: 8 },
  railIcon: { width: 42, height: 42, borderRadius: 12 },
  logo: {
    color: '#fff',
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: 1,
  },
  tab: {
    flexGrow: 1,
    flexBasis: 0,
    maxHeight: 60,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  focus: { backgroundColor: '#f7dce9' },
  link: { fontSize: 11, color: '#6e606c' },
  light: { color: '#e9d7df' },
  chosen: { color: '#792447', fontWeight: '700' },
})
