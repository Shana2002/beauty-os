import { useState } from 'react'
import { Check, Upload } from 'lucide-react'
import {
  expenseEntry,
  loadDrawer,
  parseLkr,
  post,
  PostingRejected,
  type Client,
  type Posting,
  type settings,
} from '@beautyos/shared'

export function AddExpense({
  client,
  policy,
  cancel,
  saved,
}: {
  client: Client
  policy: ReturnType<typeof settings.parse>
  cancel: () => void
  saved: (day: string) => void
}) {
  const [category, choose] = useState('')
  const [amount, enter] = useState('')
  const [day, change] = useState(policy.today)
  const [note, describe] = useState('')
  const [source, select] = useState<'drawer' | 'bank'>('drawer')
  const [file, attach] = useState<File>()
  const [pending, retain] = useState<Posting>()
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const cents = parseLkr(amount)
  const frozen = busy || !!pending
  async function save() {
    if (busy || !cents || !category) return
    lock(true)
    report('')
    let request = pending
    try {
      if (!request) {
        if (
          file &&
          (file.size > 5 * 1024 * 1024 ||
            !['image/jpeg', 'image/png', 'application/pdf'].includes(file.type))
        ) {
          report('Choose a JPEG, PNG or PDF up to 5 MB.')
          return
        }
        const session = source === 'drawer' ? (await loadDrawer(client)).session : null
        if (session?.counting) return report('Cash count in progress. Posting is paused.')
        if (source === 'drawer' && session?.business_date !== policy.today) {
          report('Open today’s drawer in Cash & bank before posting.')
          return
        }
        const key = crypto.randomUUID()
        let evidence = null
        if (file) {
          const { data } = await client.auth.getSession()
          if (!data.session) throw Error()
          evidence = data.session.user.id + '/' + key
          const upload = await client.storage
            .from('receipts')
            .upload(evidence, file, { contentType: file.type })
          if (upload.error) throw upload.error
        }
        request = {
          op: 'record_expense',
          key,
          payload: {
            category_id: category,
            paid_on: day,
            source,
            note: note.trim(),
            amount_cents: cents,
            session_id: session?.id ?? null,
            evidence,
          },
        }
        retain(request)
      }
      const result = expenseEntry.parse(await post(client, request, !!pending))
      saved(result.paid_on)
    } catch (e) {
      if (e instanceof PostingRejected) {
        retain(undefined)
        report(e.message)
      } else
        report(
          request
            ? 'Save unconfirmed. Stay on this page and retry to check the same expense.'
            : 'Unable to prepare expense. Check connection and receipt.',
        )
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <header>
        <h1>Add expense</h1>
        <button disabled={frozen} onClick={cancel}>
          Cancel
        </button>
      </header>
      <section className="panel narrow">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label>
            Category
            <select
              required
              disabled={frozen}
              value={category}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Choose category</option>
              {policy.categories
                .filter((c) => c.active)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Amount (LKR)
            <input
              disabled={frozen}
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => enter(e.target.value)}
            />
          </label>
          <label>
            Description
            <input
              disabled={frozen}
              value={note}
              maxLength={300}
              onChange={(e) => describe(e.target.value)}
            />
          </label>
          <label>
            Paid on
            <input
              disabled={frozen}
              type="date"
              required
              max={policy.today}
              value={day}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <strong>Payment method</strong>
          <div className="segments">
            {(['drawer', 'bank'] as const).map((method, i) => (
              <button
                type="button"
                key={method}
                disabled={frozen}
                aria-pressed={source === method}
                onClick={() => select(method)}
              >
                {i ? 'Bank transfer' : 'Cash'}
              </button>
            ))}
          </div>
          <label>
            <span>
              <Upload size={16} /> Upload receipt (optional)
            </span>
            <input
              type="file"
              disabled={frozen}
              accept="image/jpeg,image/png,application/pdf"
              onChange={(e) => attach(e.target.files?.[0])}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy || !cents || !category}>
            <Check size={17} />
            {busy ? 'Saving…' : pending ? 'Check and retry' : 'Save expense'}
          </button>
        </form>
      </section>
    </>
  )
}
