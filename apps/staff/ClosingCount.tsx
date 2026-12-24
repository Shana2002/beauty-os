import { useRef, useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  CashRejected,
  countReview,
  dateLabel,
  formatLkr,
  movementRows,
  parseLkr,
  postCash,
  salonDay,
  type CashRequest,
  type Client,
  type DrawerSession,
} from '@beautyos/shared'
import { Action, s } from './Controls'
import { Metric, Next, Panes, Total, u, useTablet } from './Layout'

export function ClosingCount({
  client,
  session: d,
  offline,
  verified,
  busy,
  refresh,
  message,
}: {
  client: Client
  session: DrawerSession
  offline: boolean
  verified: boolean
  busy: boolean
  refresh: () => Promise<void>
  message: string
}) {
  const wide = useTablet()
  const [amount, enter] = useState('')
  const [note, explain] = useState('')
  const [error, report] = useState('')
  const [pending, keep] = useState<CashRequest>()
  const [sending, lock] = useState(false)
  const active = useRef(false)
  const review = countReview(d)
  const [recount, edit] = useState(!!review?.needsRecount)
  const counted = parseLkr(amount)
  const diff = counted === null ? null : counted - d.expected_cents
  const reasonRequired = !!d.count && diff !== 0
  const blocked = busy || offline || !verified || sending
  async function send(request: CashRequest) {
    if (active.current || blocked) return
    active.current = true
    lock(true)
    report('')
    keep(request)
    try {
      await postCash(client, request)
      await refresh()
    } catch (e) {
      if (e instanceof CashRejected) {
        keep(undefined)
        report(e.message)
      } else report('No confirmation yet. Reconnect and check the original request.')
    } finally {
      active.current = false
      lock(false)
    }
  }
  function act(action: 'start' | 'submit' | 'resume') {
    void send({
      op: 'count_drawer',
      key: randomUUID(),
      payload: {
        action,
        session_id: d.id,
        revision: d.revision,
        ...(action === 'submit' ? { counted_cents: counted!, explanation: note.trim() } : {}),
      },
    })
  }
  const form = offline ? (
    <Text style={s.warning}>
      Connect and sync payments and expenses before balancing the drawer.
    </Text>
  ) : (
    <>
      <Text style={u.sub}>Closing count</Text>
      {!d.counting ? (
        <>
          <Text style={s.meta}>
            Starting the count pauses checkout and cash movements on every device.
          </Text>
          <Next title="Start count" disabled={blocked || !!pending} onPress={() => act('start')} />
        </>
      ) : (
        <>
          {d.count && review && (
            <>
              <Metric
                label={'Count ' + d.count.attempt + ' · ' + d.count.actor}
                value={formatLkr(d.count.counted_cents)}
              />
              <Metric label="Difference" value={formatLkr(review.difference)} />
              {d.count.explanation && <Text style={s.meta}>{d.count.explanation}</Text>}
              {review.needsRecount ? (
                <Text style={s.warning}>
                  Count the cash again and explain any remaining difference.
                </Text>
              ) : (
                <View style={u.notice}>
                  <Text style={s.good}>Count sent for admin review. Refresh after closing.</Text>
                </View>
              )}
              {!recount && (
                <Action title="Recount cash" subtle disabled={blocked} onPress={() => edit(true)} />
              )}
            </>
          )}
          {(!d.count || recount) && (
            <>
              <Text style={s.label}>{d.count ? 'Recount' : 'Counted cash'} (LKR)</Text>
              <TextInput
                accessibilityLabel="Counted cash in LKR"
                style={s.input}
                keyboardType="decimal-pad"
                value={amount}
                placeholder="0.00"
                onChangeText={enter}
                editable={!pending && !busy}
              />
              {amount !== '' && diff === null && (
                <Text style={s.warning}>
                  Enter a non-negative amount with up to two decimal places.
                </Text>
              )}
              {diff !== null && (
                <>
                  <Metric label="Difference" value={formatLkr(diff)} />
                  {diff === 0 ? (
                    <Text style={s.good}>Your count matches the drawer.</Text>
                  ) : (
                    <Text style={s.warning}>
                      {diff < 0 ? 'Shortage' : 'Overage'} · {formatLkr(Math.abs(diff))}
                    </Text>
                  )}
                  {reasonRequired && (
                    <>
                      <Text style={s.label}>Reason for difference</Text>
                      <TextInput
                        style={s.input}
                        accessibilityLabel="Reason for difference"
                        value={note}
                        onChangeText={explain}
                        editable={!pending && !busy}
                        maxLength={300}
                      />
                    </>
                  )}
                </>
              )}
              {!pending && (
                <Next
                  title={d.count ? 'Submit recount' : 'Submit count'}
                  onPress={() => act('submit')}
                  disabled={blocked || counted === null || (reasonRequired && !note.trim())}
                />
              )}
              {!pending && !d.count && (
                <Action
                  title="Cancel count and unlock"
                  subtle
                  disabled={blocked}
                  onPress={() => act('resume')}
                />
              )}
            </>
          )}
        </>
      )}
      {!!error && <Text style={s.warning}>{error}</Text>}
      {pending && (
        <Action
          title={sending ? 'Saving…' : 'Check and retry'}
          disabled={blocked}
          onPress={() => send(pending)}
        />
      )}
    </>
  )
  return (
    <Panes detail={wide ? form : undefined}>
      <View style={s.heading}>
        <Text style={s.title}>Cash drawer</Text>
        <Action
          subtle
          title="Refresh"
          disabled={offline || busy || sending || (!!pending && verified)}
          onPress={refresh}
        />
      </View>
      {!!message && (
        <Text accessibilityLiveRegion="polite" style={s.accent}>
          {message}
        </Text>
      )}
      <View style={s.sheet}>
        <Text style={u.sub}>{dateLabel(d.business_date, 'full')}</Text>
        <Text style={s.meta}>
          Opened by {d.opened_by} · {d.counting ? 'Counting · Posting paused' : 'Drawer open'}
        </Text>
        {d.business_date !== salonDay() && (
          <Text style={s.warning}>Close this previous day before opening today’s drawer.</Text>
        )}
        <Metric label="Opening float" value={formatLkr(d.opening_cents)} />
        {movementRows(d.moves).map(([label, n]) => (
          <Metric key={label} label={label} value={(n > 0 ? '+' : '') + formatLkr(n).slice(4)} />
        ))}
        {(offline || !verified) && (
          <Text style={s.warning}>
            Estimate from the last update and this device’s saved cash entries. Other devices may
            have changed the balance.
          </Text>
        )}
        <Total
          label={offline || !verified ? 'Estimated cash' : 'Expected cash'}
          amount={d.expected_cents}
        />
      </View>
      {wide ? (
        <Text style={s.meta}>Customer bank transfers go straight to the bank balance.</Text>
      ) : (
        form
      )}
    </Panes>
  )
}
