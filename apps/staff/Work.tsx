import { createContext, useContext, useSyncExternalStore } from 'react'
import { Alert, Text, View, Pressable } from 'react-native'
import { openDatabaseSync } from 'expo-sqlite'
import * as SecureStore from 'expo-secure-store'
import { type Client, type Member, formatLkr, localTime, salonDay } from '@beautyos/shared'
import { Action, s } from './Controls'
import { device } from './device'
import { expired, related, type Entry } from './offline'
import { StaffWork } from './sync'

import { binding, type Shop } from '@beautyos/shared'
import { database, pending } from './binding'
type Access = { project: string; member: Member; authId: string; refresh: string; last: number }
const sessionKey = (shop: Shop) => 'beautyos.session.' + binding(shop)
export function remember(
  shop: Shop,
  member: Member,
  authId: string,
  refresh: string,
  last: number,
) {
  SecureStore.setItem(
    sessionKey(shop),
    JSON.stringify({ project: binding(shop), member, authId, refresh, last }),
    { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
  )
}
export function forget(shop: Shop) {
  SecureStore.setItem(sessionKey(shop), '')
}
export function restore(shop: Shop): Access | undefined {
  const raw = SecureStore.getItem(sessionKey(shop))
  if (!raw) return
  const saved: Access = JSON.parse(raw)
  if (
    saved.project === binding(shop) &&
    saved.member.role === 'staff' &&
    saved.authId &&
    saved.refresh &&
    !expired(saved.last)
  )
    return saved
  forget(shop)
}
export function storageFor(shop: Shop) {
  const { file, prefix } = database(shop)
  const db = openDatabaseSync(file, { useNewConnection: true })
  let closed = false
  return {
    pending() {
      if (!db.getFirstSync("select name from sqlite_master where type='table' and name='work'"))
        return false
      return pending(
        db.getAllSync<{ owner: string; ledger: string; draft: string }>(
          'select owner,ledger,draft from work',
        ),
        shop,
      )
    },
    open(client: Client, member: Member, authId: string) {
      return new StaffWork(client, authId, device(db, [prefix, authId, member.id].join('|')))
    },
    close() {
      if (closed) return
      db.closeSync()
      closed = true
    },
  }
}
export const Workspace = createContext<StaffWork | null>(null)
export function useWork() {
  const work = useContext(Workspace)!
  useSyncExternalStore(work.subscribe, work.snapshot)
  return work
}
export function SyncBanner({ open }: { open: () => void }) {
  const work = useWork()
  const queue = work.state.queue
  const issues = queue.filter((e) => e.error).length
  if (work.online && !queue.length && !work.warning) return null
  return (
    <Pressable
      accessibilityRole="button"
      onPress={open}
      style={{
        backgroundColor: issues ? '#fae5e7' : '#fff1d8',
        paddingVertical: 10,
        paddingHorizontal: 18,
      }}
    >
      <Text style={issues ? s.warning : s.accent} accessibilityLiveRegion="polite">
        {!work.online ? 'Offline · ' : work.syncing ? 'Syncing · ' : ''}
        {queue.length ? queue.length + ' saved on device · ' : ''}
        {issues ? issues + ' need attention · ' : ''}View sync status
      </Text>
      {!!work.warning && <Text style={s.warning}>{work.warning}</Text>}
    </Pressable>
  )
}
function details(entry: Entry, work: StaffWork) {
  const c = entry.change
  if (c.op === 'customer') return 'Customer profile'
  if (c.op === 'status') return c.row.lines.map((l) => l.name).join(', ')
  if (c.op === 'booking')
    return c.form.lines
      .map((l) => work.view.catalog?.items.find((i) => i.id === l.item_id)?.name)
      .join(', ')
  if (c.op === 'record_expense')
    return [c.payload.paid_on, c.payload.note, c.payload.evidence ? 'Receipt attached' : '']
      .filter(Boolean)
      .join(' · ')
  const lines =
    c.op === 'issue_invoice'
      ? c.payload.bill.lines.map(
          (l) =>
            l.quantity +
            ' × ' +
            (work.view.catalog?.items.find((i) => i.id === l.item_id)?.name ?? l.item_id) +
            ' · ' +
            formatLkr(l.unit_cents),
        )
      : []
  return [
    ...lines,
    'transfer' in c.payload
      ? 'Reference ' + c.payload.transfer.reference
      : 'Tendered ' + formatLkr(c.payload.tendered_cents),
  ].join('\n')
}
export function SyncStatus() {
  const work = useWork()
  const { queue, recent } = work.state
  function resolve(entry: Entry) {
    const key = entry.change.key
    const group = related(queue, key)
    Alert.alert(
      'Reconciled with the owner?',
      group.map((e) => e.label).join('\n') +
        '\n\nOnly confirm after checking the records and accounting for any money with the owner. These entries will be archived on this device and will stop retrying.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Mark reconciled',
          onPress: () =>
            work.resolve(
              key,
              group.map((e) => e.change.key),
            ),
        },
      ],
    )
  }
  return (
    <View style={{ gap: 10, marginVertical: 16 }}>
      <Text style={s.name}>Sync status · {work.online ? 'Online' : 'Offline'}</Text>
      <Text style={s.meta}>
        {queue.length
          ? 'Keep this device until all entries sync. Sign back into this account to continue after signing out.'
          : 'No changes waiting to sync.'}
      </Text>
      {queue.map((entry) => (
        <View key={entry.change.key} style={s.sheet}>
          <Text style={s.name}>{entry.label}</Text>
          <Text style={s.meta}>
            {salonDay(new Date(entry.at))} · {localTime(new Date(entry.at).toISOString())} ·{' '}
            {entry.change.key.slice(0, 8)}
          </Text>
          <Text style={s.meta}>{details(entry, work)}</Text>
          {entry.error ? (
            <>
              <Text style={s.warning}>Needs attention · {entry.error}</Text>
              <Action
                disabled={!work.online || work.syncing}
                title="Retry original request"
                onPress={() => work.retry(entry.change.key)}
              />
              <Action
                disabled={!work.online || work.syncing}
                subtle
                title="Reconciled with owner"
                onPress={() => resolve(entry)}
              />
            </>
          ) : (
            <Text style={s.accent}>
              {entry.depends.some((k) => queue.some((e) => e.change.key === k))
                ? 'Waiting for a linked entry'
                : 'Waiting to sync'}
            </Text>
          )}
        </View>
      ))}
      {recent.slice(0, 10).map((r) => (
        <Text key={r.key} style={s.meta}>
          {r.resolved ? 'Reconciled' : 'Synced'} · {r.label} · {r.key.slice(0, 8)}
        </Text>
      ))}
    </View>
  )
}
