import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Zap } from 'lucide-react'
import {
  connect,
  endSession,
  idleMs,
  readAccess,
  signIn,
  type Client,
  type Member,
} from '@flash/shared'
import { Workspace } from './Workspace'
import { checkPasswordLink, passwordLink } from './passwordLink'
import './style.css'

export function Brand() {
  return (
    <div className="brand">
      <span>
        <Zap size={24} />
      </span>
      <div>
        <strong>FLASH</strong>
        <small>Salon Studio</small>
      </div>
    </div>
  )
}

function makeClient(detectSessionInUrl: boolean) {
  const env = import.meta.env
  return connect(
    env.VITE_SUPABASE_URL,
    env.VITE_SUPABASE_PUBLISHABLE_KEY,
    env.VITE_ENVIRONMENT,
    detectSessionInUrl,
  )
}

type Challenge = { id: string; qr?: string; secret?: string }
async function challenge(client: Client): Promise<Challenge> {
  const mfa = client.auth.mfa
  const factors = await mfa.listFactors()
  if (factors.error) throw factors.error
  const verified = factors.data.totp[0]
  if (verified) return { id: verified.id }
  for (const factor of factors.data.all) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified')
      await mfa.unenroll({ factorId: factor.id })
  }
  const enrollment = await mfa.enroll({ factorType: 'totp', issuer: 'Flash Salon Studio' })
  if (enrollment.error) throw enrollment.error
  return {
    id: enrollment.data.id,
    qr: enrollment.data.totp.qr_code,
    secret: enrollment.data.totp.secret,
  }
}

function Portal({ reset }: { reset: (notice: string) => void }) {
  const [link] = useState(() => passwordLink(location))
  const [linkStatus, setLinkStatus] = useState<'checking' | 'ready' | 'invalid'>(
    link ? 'checking' : 'ready',
  )
  const ready = linkStatus === 'ready'
  const [client] = useState(() => {
    try {
      return makeClient(link === 'invite' || link === 'recovery')
    } catch {
      return null
    }
  })
  const [member, setMember] = useState<Member>()
  const [factor, setFactor] = useState<Challenge>()
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  function logout(notice = '') {
    reset(notice)
    if (client) void endSession(client).catch(() => {})
  }
  useEffect(() => {
    if (!link || !client) return
    let active = true
    checkPasswordLink(client, link)
      .catch(() => null)
      .then((result) => {
        if (!active) return
        history.replaceState(null, '', location.pathname)
        setFactor(result?.factor)
        setLinkStatus(result ? 'ready' : 'invalid')
      })
    return () => {
      active = false
    }
  }, [client, link])
  useEffect(() => {
    if (!client || !(member || factor || link)) return
    // Pending MFA and password setup keep the shorter sign-in window.
    const timeout = member ? idleMs : 5 * 60 * 1000
    let last = Date.now()
    let alive = true
    const check = () => {
      if (alive && Date.now() - last >= timeout) logout('Locked after inactivity. Sign in again.')
    }
    const activity = () => {
      check()
      last = Date.now()
    }
    const events = ['pointerdown', 'keydown', 'wheel']
    events.forEach((e) => window.addEventListener(e, activity, true))
    document.addEventListener('visibilitychange', check)
    const timer = setInterval(check, 1000)
    const poll = setInterval(async () => {
      if (!member) return
      try {
        const current = await readAccess(client)
        if (current.role === 'admin' && current.id === member.id) return
      } catch {}
      if (alive) logout('Session ended. Sign in again.')
    }, 30000)
    return () => {
      alive = false
      clearInterval(timer)
      clearInterval(poll)
      document.removeEventListener('visibilitychange', check)
      events.forEach((e) => window.removeEventListener(e, activity, true))
    }
  }, [client, member, factor, link])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client || busy || !ready) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '')
    setError('')
    setBusy(true)
    try {
      if (factor) {
        const { error } = await client.auth.mfa.challengeAndVerify({
          factorId: factor.id,
          code: value('code'),
        })
        if (error) return setError('Check the latest six-digit code and try again.')
        if (link) return setFactor(undefined)
      }
      if (link) {
        if (value('password') !== value('repeat')) return setError('Passwords must match.')
        const { error } = await client.auth.updateUser({ password: value('password') })
        if (error?.code === 'same_password')
          return setError('Choose a password different from your current password.')
        if (error)
          return setError(
            'Unable to save this password. Try a different password or check your connection.',
          )
        return logout(
          'Password saved. Staff can now sign in on Android. Administrators can sign in here.',
        )
      }
      const account = factor
        ? await readAccess(client)
        : await signIn(client, value('email'), value('password'))
      if (account.role === 'mfa') setFactor(await challenge(client))
      else if (account.role === 'admin') {
        setFactor(undefined)
        setMember(account)
      } else logout('Use the staff app to sign in with this account.')
    } catch {
      if (!factor && !link) logout('Unable to sign in. Check your account and connection.')
      else setError('Unable to verify your account. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (member && client) return <Workspace client={client} me={member} logout={logout} />
  function title() {
    if (linkStatus === 'invalid') return 'Link unavailable'
    if (factor?.qr) return 'Set up verification'
    if (factor) return link ? 'Verify your identity' : 'Verify your sign-in'
    if (link === 'recovery') return 'Reset your password'
    if (link === 'invite') return 'Set your password'
    return 'Sign in'
  }
  return (
    <main className="login">
      <aside>
        <Brand />
        <div className="mark" aria-hidden>
          <Zap strokeWidth={0.6} />
        </div>
        <p>Kochchikade · Sri Lanka</p>
      </aside>
      <section>
        <form className="auth" onSubmit={submit} key={factor?.id}>
          <div className="eyebrow">
            <LockKeyhole size={16} />
            {link === 'invite'
              ? 'Employee invitation'
              : link
                ? 'Account recovery'
                : 'Studio administration'}
          </div>
          <h1>{title()}</h1>
          {import.meta.env.VITE_ENVIRONMENT === 'development' && (
            <p>Test environment. Use fictional client details only.</p>
          )}
          {client && linkStatus === 'checking' && <p role="status">Checking your link…</p>}
          {linkStatus === 'invalid' && (
            <p role="alert">This email link is invalid or has expired. Request a new link.</p>
          )}
          {ready && factor && (
            <>
              {factor.qr && (
                <>
                  <p>Scan with your authenticator app or enter this setup key.</p>
                  <img width="180" alt="Authenticator setup code" src={factor.qr} />
                  <code>{factor.secret}</code>
                </>
              )}
              <label>
                Authenticator code
                <input
                  name="code"
                  autoFocus
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                />
              </label>
            </>
          )}
          {ready && !factor && (
            <>
              {!link && (
                <label>
                  Email
                  <input
                    type="email"
                    name="email"
                    required
                    placeholder="you@example.com"
                    autoComplete="username"
                  />
                </label>
              )}
              <label>
                {link ? 'New password' : 'Password'}
                <div className="password">
                  <input
                    name="password"
                    type={show ? 'text' : 'password'}
                    autoComplete={link ? 'new-password' : 'current-password'}
                    minLength={link ? 12 : 1}
                    placeholder={link ? 'At least 12 characters' : 'Enter your password'}
                    required
                  />
                  <button
                    type="button"
                    aria-label={show ? 'Hide password' : 'Show password'}
                    onClick={() => setShow(!show)}
                  >
                    {show ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </label>
              {link && (
                <label>
                  Confirm password
                  <input
                    name="repeat"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                  />
                </label>
              )}
            </>
          )}
          {!client && (
            <p role="alert">
              Configure the admin environment and Supabase publishable key to sign in.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {ready && (
            <button className="primary" disabled={busy || !client}>
              {busy ? 'Please wait…' : factor ? 'Verify' : link ? 'Save password' : 'Sign in'}
              <ArrowRight size={17} />
            </button>
          )}
          {(factor || link) && (
            <button type="button" onClick={() => logout()}>
              Back to sign in
            </button>
          )}
        </form>
      </section>
    </main>
  )
}
function App() {
  const [state, set] = useState({ key: 0, notice: '' })
  return (
    <>
      {state.notice && (
        <button className="notice" role="status" onClick={() => set({ ...state, notice: '' })}>
          {state.notice} ×
        </button>
      )}
      <Portal
        key={state.key}
        reset={(notice) => {
          history.replaceState(null, '', '/')
          set({ key: state.key + 1, notice })
        }}
      />
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
