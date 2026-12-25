import { useState, useEffect, useRef, type FormEvent } from 'react'
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  ContactRound,
  LayoutGrid,
  LogOut,
  Mail,
  MapPin,
  Plus,
  ReceiptText,
  Users,
  Box,
  Wallet,
  ChartNoAxesColumn,
  FileText,
  Info,
  UserRound,
} from 'lucide-react'
import {
  team,
  profile,
  initials,
  timeLabel,
  summary,
  type Client,
  type Employee,
  type Member,
  type Profile,
} from '@flash/shared'
import { AppointmentsPage } from './Appointments'
import { CustomersPage } from './Customers'
import { Transactions } from './Transactions'
import { useShop } from './shop'
import { Brand } from './main'
import { CatalogPage } from './Catalog'
import { Reports, type ReportLink } from './Reports'
import { CashPage } from './CashPage'

const links = [
  ['Overview', LayoutGrid],
  ['Appointments', CalendarDays],
  ['Customers', Users],
  ['Catalog', Box],
  ['Employees', ContactRound],
  ['Bills & payments', ReceiptText],
  ['Expenses', FileText],
  ['Cash & bank', Wallet],
  ['Reports', ChartNoAxesColumn],
] as const
type Props = { me: Member; client: Client; logout: () => void }
export function Workspace({ me, client, logout }: Props) {
  const shop = useShop()
  const [section, select] = useState('Overview')
  const [editor, edit] = useState<Employee | null>()
  const [employees, setTeam] = useState<Employee[]>()
  const [counts, setCounts] = useState<ReturnType<typeof summary.parse>>()
  const [message, notify] = useState('')
  const [refresh, reload] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const [overview, roster] = await Promise.all([
        client.rpc('owner_summary'),
        client.rpc('list_employees'),
      ])
      if (!active) return
      if (overview.error || roster.error) throw Error()
      setCounts(summary.parse(overview.data))
      setTeam(team.parse(roster.data))
    }
    load().catch(() => {
      if (active) {
        setTeam(undefined)
        setCounts(undefined)
        notify('Could not load the team. Check your connection and refresh.')
      }
    })
    return () => {
      active = false
    }
  }, [refresh, client])
  const [link, setLink] = useState<ReportLink>({})
  function go(page: string, target: ReportLink = {}) {
    setLink(target)
    select(page)
    edit(undefined)
    notify('')
    reload((r) => r + 1)
  }
  return (
    <div className="shell">
      <aside>
        <Brand />
        <nav>
          {links.map(([name, Icon]) => (
            <button
              key={name}
              aria-current={section === name ? 'page' : undefined}
              onClick={() => go(name)}
            >
              <Icon size={18} />
              {name}
            </button>
          ))}
        </nav>
        <div className="foot">
          <p>
            <MapPin size={15} /> {shop.displayName}
          </p>
          <div className="me">
            <span className="avatar">{initials(me.name)}</span>
            <div>
              {me.name}
              <small>Administrator</small>
            </div>
            <button title="Sign out" aria-label="Sign out" onClick={() => logout()}>
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </aside>
      <main>
        {section === 'Appointments' ? (
          <AppointmentsPage initialDay={link.day} client={client} />
        ) : section === 'Customers' ? (
          <CustomersPage client={client} />
        ) : section === 'Bills & payments' || section === 'Expenses' ? (
          <Transactions
            initialRecord={link.record}
            cash={() => go('Cash & bank')}
            key={section}
            client={client}
            kind={section === 'Expenses' ? 'expenses' : 'bills'}
          />
        ) : section === 'Catalog' ? (
          <CatalogPage client={client} />
        ) : section === 'Cash & bank' ? (
          <CashPage initialDay={link.day} client={client} />
        ) : section === 'Overview' || section === 'Reports' ? (
          <>
            <Reports
              key={section}
              client={client}
              overview={section === 'Overview'}
              link={link}
              go={go}
            />
            {section === 'Overview' && (
              <section className="panel">
                <h2>Team access</h2>
                {counts && (
                  <div className="metrics">
                    {[
                      ['Active employees', counts.active],
                      ['Linked accounts', counts.accounts],
                      ['Awaiting invitation', counts.pending],
                    ].map(([name, count]) => (
                      <button key={name} onClick={() => go('Employees')}>
                        {name}
                        <b>{count}</b>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        ) : editor !== undefined ? (
          <Editor
            me={me}
            client={client}
            employee={editor}
            done={(msg) => {
              go('Employees')
              notify(msg)
            }}
          />
        ) : (
          <>
            <header>
              <h1>Employees</h1>
              <button
                className="primary"
                onClick={() => {
                  notify('')
                  edit(null)
                }}
              >
                <Plus size={18} /> Invite employee
              </button>
            </header>
            <section className="panel">
              <h2>Studio team</h2>
              <div className="row heading">
                <span>Employee</span>
                <span>Job</span>
                <span>Typical shift</span>
                <span>Access</span>
              </div>
              {employees?.map((person) => (
                <button
                  className="row"
                  key={person.id}
                  onClick={() => {
                    edit(person)
                    notify('')
                  }}
                >
                  <strong>
                    <span className="avatar">{initials(person.name)}</span>
                    {person.name}
                  </strong>
                  <span>{person.job}</span>
                  <span>
                    {timeLabel(person.start)} – {timeLabel(person.end)}
                  </span>
                  <span>
                    <em>
                      {!person.active
                        ? 'Inactive'
                        : person.role === 'none'
                          ? 'No login'
                          : !person.linked
                            ? 'Invite pending'
                            : person.role === 'admin'
                              ? 'Administrator'
                              : 'Staff'}
                    </em>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
              <p className="hint">
                <Info size={16} /> Employees without a login can still have working hours.
              </p>
            </section>
          </>
        )}
        {message && (
          <p role="status" className="hint">
            {message}
            <button onClick={() => go(section)}>Refresh</button>
          </p>
        )}
      </main>
    </div>
  )
}

function Editor({
  client,
  me,
  employee,
  done,
}: {
  client: Client
  me: Member
  employee: Employee | null
  done: (message: string) => void
}) {
  const [draft, set] = useState<Profile>(
    employee ?? {
      role: 'staff',
      email: null,
      name: '',
      job: '',
      start: '10:00',
      end: '19:00',
      active: true,
    },
  )
  const [saving, wait] = useState(false)
  const [reset, setReset] = useState<'idle' | 'sending' | 'sent' | 'limited' | 'denied' | 'failed'>(
    'idle',
  )
  const busy = saving || reset === 'sending'
  const [error, report] = useState('')
  const attempt = useRef({ json: '', key: '' })
  const own = me.id === employee?.id
  const inviting = draft.active && draft.role !== 'none' && !employee?.linked
  const canReset =
    employee?.active &&
    employee.linked &&
    employee.role === 'staff' &&
    employee.email &&
    draft.active &&
    draft.role === 'staff'
  async function sendReset() {
    if (!canReset || busy || reset === 'sent') return
    setReset('sending')
    try {
      const { data, error, response } = await client.functions.invoke('invite-employee', {
        body: { employee: employee.id, action: 'reset-password' },
      })
      if (response?.status === 429) return setReset('limited')
      if (response?.status === 403) return setReset('denied')
      setReset(!error && data?.sent === true ? 'sent' : 'failed')
    } catch {
      setReset('failed')
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const parsed = profile.safeParse(draft)
    if (!parsed.success) return report(parsed.error.issues[0].message)
    const json = JSON.stringify(parsed.data)
    if (attempt.current.json !== json) attempt.current = { json, key: crypto.randomUUID() }
    wait(true)
    report('')
    try {
      const { error, data } = await client.rpc('save_employee', {
        request_key: attempt.current.key,
        profile: parsed.data,
      })
      if (error || !data)
        return report(
          error?.code === '23505'
            ? 'This email already belongs to a team member.'
            : error?.code === '40001'
              ? 'This profile changed. Go back and reopen it.'
              : 'Save could not be confirmed. Check the connection and retry.',
        )
      if (inviting) {
        const sent = await client.functions
          .invoke('invite-employee', { body: { employee: data } })
          .catch(() => null)
        if (!sent?.data?.sent)
          return done(
            'Employee saved. Invitation unconfirmed. Check the profile and retry if pending.',
          )
      }
      done(inviting ? 'Invitation sent.' : 'Profile saved.')
    } catch {
      report('Check your connection and try again.')
    } finally {
      wait(false)
    }
  }
  const permissions =
    draft.role === 'admin'
      ? [
          'Manage employees and access',
          'Verify transfers and issue refunds',
          'Close the drawer and view reports',
        ]
      : [
          'Create and adjust bills',
          'Record payments and expenses',
          'Book appointments',
          'Submit a cash count',
        ]
  return (
    <>
      <header>
        <h1>{employee ? 'Employee profile' : 'Invite employee'}</h1>
        <button onClick={() => done('')} disabled={busy}>
          <ArrowLeft size={17} />
          Back
        </button>
      </header>
      <div className="editor">
        <form className="panel" onSubmit={save}>
          <label>
            Name
            <input
              autoFocus
              required
              maxLength={100}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            Email
            <input
              type="email"
              required={draft.role !== 'none'}
              disabled={!!employee?.email || draft.role === 'none'}
              maxLength={254}
              value={draft.email ?? ''}
              onChange={(e) => set({ ...draft, email: e.target.value })}
            />
          </label>
          <label>
            Job
            <input
              required
              maxLength={80}
              value={draft.job}
              onChange={(e) => set({ ...draft, job: e.target.value })}
            />
          </label>
          <label>
            Access
            <select
              disabled={own}
              value={draft.role}
              onChange={(e) =>
                set({
                  ...draft,
                  role: e.target.value as Profile['role'],
                  email: e.target.value === 'none' ? null : draft.email,
                })
              }
            >
              <option value="staff">Staff</option>
              <option value="admin">Administrator</option>
              {!employee?.email && <option value="none">No login · Scheduling only</option>}
            </select>
          </label>
          <div className="times">
            {(['start', 'end'] as const).map((field) => (
              <label key={field}>
                Shift {field}
                <input
                  type="time"
                  required
                  value={draft[field]}
                  onChange={(e) => set({ ...draft, [field]: e.target.value })}
                />
              </label>
            ))}
          </div>
          {employee && !own && (
            <label className="toggle">
              <input
                type="checkbox"
                checked={draft.active}
                onChange={(e) => set({ ...draft, active: e.target.checked })}
              />
              Active employee
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {saving ? 'Saving…' : inviting ? 'Send invitation' : 'Save changes'}
          </button>
        </form>
        <section className="panel">
          <h2>
            <UserRound size={18} />{' '}
            {draft.role === 'none'
              ? 'Scheduling only'
              : draft.role === 'admin'
                ? 'Administrator access'
                : 'Staff access'}
          </h2>
          {draft.active &&
            draft.role !== 'none' &&
            permissions.map((item) => (
              <p className="permission" key={item}>
                <Check size={18} />
                {item}
              </p>
            ))}
          <p className="hint">
            <Info size={18} />
            {!draft.active
              ? 'Saving will sign this employee out on every device. Their history will be preserved.'
              : draft.role === 'none'
                ? 'No invitation will be sent.'
                : draft.role === 'admin'
                  ? 'Administrators must verify sign-in with an authenticator app.'
                  : 'Only administrators can verify transfers, close the drawer and manage employees.'}
          </p>
          {canReset && (
            <div className="staff-reset">
              <h2>Password reset</h2>
              <p>
                Send a link to <strong>{employee.email}</strong> so they can choose a new password.
              </p>
              <button type="button" onClick={sendReset} disabled={busy || reset === 'sent'}>
                <Mail size={17} />
                {reset === 'sending' ? 'Sending…' : 'Send password reset email'}
              </button>
              {reset === 'sent' && (
                <p role="status">
                  Reset email requested. Ask them to check their inbox and spam folder.
                </p>
              )}
              {reset === 'limited' && (
                <p role="alert">Too many requests. Wait a minute and try again.</p>
              )}
              {reset === 'denied' && (
                <p role="alert">Access changed. Reopen the profile and check staff access.</p>
              )}
              {reset === 'failed' && (
                <p role="alert">
                  Could not confirm the reset email. Check your connection and try again.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  )
}
