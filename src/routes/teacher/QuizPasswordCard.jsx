/**
 * T-259: an optional password a student enters before starting. The secret
 * lives in a document no client can open; this card reads and writes it only
 * through Flask (app/api/quiz_password.py), and only once the teacher opens
 * the card. The quiz document it is passed carries just the public flags
 * (`password_required`, `password_every_attempt`, `password_per_class`),
 * which is all a student can ever see.
 *
 * Built to the owner's mockup (2026-12-12, "lets make this", then "Add this
 * three"): a header with the status and an ON/OFF switch; the password with
 * Copy, Generate New and Display Fullscreen; Security & Class Settings (ask on
 * every attempt, a password per class section, auto-expire); Access Tracking;
 * and Cancel Changes / Save Password Settings / Display to Class. Edits wait
 * for Save; only the header switch saves at once.
 */
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { fetchUsersByIds } from '@/lib/roster'
import { formatDay, formatTime } from '@/lib/deliverables'
import {
  EXPIRY_CHOICES,
  classEntryPassword,
  generateQuizPassword,
  passwordReady,
  passwordSummary,
  quizClassIds,
  passwordStatus,
  settingsBody,
  settingsForm,
  settingsProblems,
  summarizePasswordLog,
} from '@/lib/quizPassword'
import { ChevronRight, Copy, Eye, EyeOff, Lock, X } from '@/components/icons'
import { navy, ink, green, red, gold, mono } from '@/theme'
import { confirmDialog } from '@/components/ui/dialogs'
import { toast } from '@/components/ui/toast'
import { useDialogBehavior } from '@/components/ui/useDialogBehavior'

const MUTED = '#4E5D78'
const LINE = '#E3E6EE'
const FIELD_LINE = '#D5DAE5'
const GRID_ROWS = 6

const STATUS_PILL = {
  active: { label: 'Active', bg: '#E3F4EC', fg: '#166534' },
  expired: { label: 'Expired', bg: '#FDF3E1', fg: '#8A5A00' },
  off: { label: 'Off', bg: '#EEF1F7', fg: '#3A4A6B' },
}

const button = {
  minHeight: 38, padding: '0 14px', borderRadius: 10, border: `1px solid ${FIELD_LINE}`, background: '#FFFFFF',
  color: navy, fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, whiteSpace: 'nowrap',
}
const primary = { ...button, border: 0, background: navy, color: '#FFFFFF' }
const linkButton = { background: 'none', border: 0, padding: 0, color: navy, fontSize: 12.5, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }
const sectionTitle = { fontSize: 14, fontWeight: 800, color: ink, margin: 0 }
const hintText = { fontSize: 12, color: MUTED, margin: 0, lineHeight: 1.5 }

const when = (at) => {
  const d = at ? new Date(at) : null
  return d && Number.isFinite(d.getTime()) ? `${formatDay(d)}, ${formatTime(d)}` : ''
}
const minutesLabel = (m) => (m % 60 === 0 ? `${m / 60} ${m === 60 ? 'Hour' : 'Hours'}` : `${m} Minutes`)

/** Read in event handlers only (load, save), never during render. */
const clockNow = () => Date.now()

export function QuizPasswordCard({ quiz, refetch, classes = [] }) {
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(null)
  const [form, setForm] = useState(null)
  const [loadedAt, setLoadedAt] = useState(0)
  const [pendingOn, setPendingOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [names, setNames] = useState({})
  const [display, setDisplay] = useState(false)
  const classIds = quizClassIds(quiz)

  async function load() {
    setBusy(true)
    setError(null)
    try {
      const data = await api(`/api/quizzes/${quiz.id}/password`)
      setSaved(data)
      setForm(settingsForm(data))
      setLoadedAt(clockNow())
      const ids = [...new Set((data.log ?? []).map((r) => r.student_id).filter(Boolean))]
      const users = ids.length ? await fetchUsersByIds(ids) : []
      setNames(Object.fromEntries(users.map((u) => [u.id, `${u.first_name ?? ''} ${u.last_name ?? ''}`.trim() || 'A student'])))
      return data
    } catch {
      setError('Could not load the quiz password. Check your connection and try again.')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function put(body, done) {
    setBusy(true)
    setError(null)
    try {
      const data = await api(`/api/quizzes/${quiz.id}/password`, { method: 'PUT', body })
      setSaved((s) => ({ ...s, ...data }))
      setForm(settingsForm(data))
      setPendingOn(false)
      setLoadedAt(clockNow())
      refetch()
      toast.success(done)
      return true
    } catch (err) {
      setError(err?.status === 400 ? err.message : 'Could not save the password settings. Check your connection and try again.')
      return false
    } finally {
      setBusy(false)
    }
  }

  function toggleOpen() {
    if (!open && !saved) load()
    setOpen((o) => !o)
  }

  async function switchProtection(next) {
    if (busy) return
    let current = saved
    if (!current) {
      setOpen(true)
      current = await load()
      if (!current) return
    }
    if (!next) {
      setPendingOn(false)
      if (current.required) await put({ required: false }, 'Password off. It is kept for when you turn it back on.')
      return
    }
    if (!passwordReady(current, classIds)) {
      // Nothing to turn on yet: open the card and let Save turn it on with the password.
      setOpen(true)
      setPendingOn(true)
      setError(current.per_class
        ? 'Give every class its password, or set a shared one, then press Save Password Settings to turn it on.'
        : 'Type or generate a password, then press Save Password Settings to turn it on.')
      return
    }
    await put({ required: true }, 'Password on. Students need it to start.')
  }

  const required = saved ? saved.required === true : quiz.password_required === true
  const willBeOn = required || pendingOn
  const body = saved && form ? settingsBody(saved, form, classIds) : null
  const dirty = !!body || pendingOn
  const problems = form ? settingsProblems(form, { saved: saved ?? {}, required: willBeOn, classIds }) : null

  async function saveSettings() {
    const request = { ...(body ?? {}) }
    if (pendingOn) request.required = true
    if (!Object.keys(request).length) return
    const resetsPasses = request.password || request.class_passwords || 'per_class' in request
    if (resetsPasses && required && quiz.status !== 'draft' && !(await confirmDialog({
      title: 'Save the New Password Settings?',
      message: 'Students who already entered the password need to enter the new one to start. An attempt already started carries on, and no score changes.',
      confirmLabel: 'Save Settings',
    }))) return
    put(request, pendingOn ? 'Password on. Students need it to start.' : 'Password settings saved.')
  }

  function cancelChanges() {
    setForm(settingsForm(saved))
    setPendingOn(false)
    setError(null)
  }

  // Re-read the clock when entry closes, so the pill turns Expired on its own
  // instead of saying Active until the card is reloaded.
  useEffect(() => {
    const closes = saved?.required && saved?.expires_at ? new Date(saved.expires_at).getTime() : NaN
    const wait = closes - clockNow()
    if (!Number.isFinite(wait) || wait <= 0) return undefined
    const timer = setTimeout(() => setLoadedAt(clockNow()), wait + 1000)
    return () => clearTimeout(timer)
  }, [saved?.required, saved?.expires_at])

  const status = saved ? passwordStatus(saved, loadedAt) : (required ? 'active' : 'off')
  const pill = STATUS_PILL[status]
  const summary = pendingOn
    ? 'Not on yet: save a password to turn it on.'
    : passwordSummary({
      status,
      everyAttempt: saved ? saved.every_attempt : quiz.password_every_attempt === true,
      perClass: saved ? saved.per_class : quiz.password_per_class === true,
    })
  const classLabel = (id) => {
    const c = classes.find((x) => x.id === id)
    return c ? (c.subject ? `${c.section} · ${c.subject}` : c.section) : 'A class'
  }
  const displayEntries = !saved ? [] : saved.per_class
    ? classIds.map((id) => ({ label: classLabel(id), password: classEntryPassword(saved, id) })).filter((e) => e.password)
    : (saved.password ? [{ label: null, password: saved.password }] : [])

  return (
    <div className="mt-4" style={{ background: '#FFFFFF', border: `1px solid ${LINE}`, borderRadius: 14, overflow: 'hidden' }}>
      <div className="flex flex-wrap items-center justify-between gap-3" style={{ padding: '14px 18px' }}>
        <div className="flex items-center gap-3" style={{ minWidth: 0 }}>
          <span aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10, background: '#EEF1F7', color: navy, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Lock className="h-4 w-4" />
          </span>
          <div style={{ minWidth: 0 }}>
            <span className="flex flex-wrap items-center gap-2" style={{ fontSize: 14.5, fontWeight: 800, color: ink }}>
              Quiz Password
              <span data-testid="password-status" style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.04em', padding: '2px 9px', borderRadius: 999, background: pill.bg, color: pill.fg }}>{pill.label}</span>
            </span>
            <p style={{ fontSize: 12.5, color: MUTED, margin: '3px 0 0' }}>{summary}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={willBeOn}
            aria-label="Students Need the Password"
            disabled={busy}
            onClick={() => switchProtection(!willBeOn)}
            className="disabled:opacity-60"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 6px 4px 10px', borderRadius: 999, border: `1px solid ${willBeOn ? 'rgba(31,138,91,0.35)' : FIELD_LINE}`, background: willBeOn ? '#EAF6F0' : '#F6F7FA', cursor: 'pointer', fontFamily: 'inherit' }}
          >
            <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.06em', color: willBeOn ? '#166534' : '#3A4A6B' }}>{willBeOn ? 'ON' : 'OFF'}</span>
            <span aria-hidden="true" style={{ width: 34, height: 20, borderRadius: 999, background: willBeOn ? green : '#C5CCDA', position: 'relative', transition: 'background 120ms' }}>
              <span style={{ position: 'absolute', top: 2, left: willBeOn ? 16 : 2, width: 16, height: 16, borderRadius: '50%', background: '#FFFFFF', transition: 'left 120ms' }} />
            </span>
          </button>
          <button
            type="button"
            onClick={toggleOpen}
            aria-expanded={open}
            aria-label={open ? 'Hide Password Settings' : 'Show Password Settings'}
            title={open ? 'Hide Password Settings' : 'Show Password Settings'}
            style={{ ...button, width: 38, padding: 0 }}
          >
            <ChevronRight className="h-4 w-4" style={{ transform: open ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform 120ms' }} />
          </button>
        </div>
      </div>

      {open && (
        <div style={{ borderTop: `1px solid ${LINE}` }}>
          {!saved && busy && <p style={{ fontSize: 13, color: MUTED, margin: 0, padding: '14px 18px' }}>Loading…</p>}
          {!saved && !busy && error && <p role="alert" style={{ fontSize: 13, color: red, margin: 0, padding: '14px 18px' }}>{error}</p>}
          {saved && form && (
            <QuizPasswordBody
              saved={saved}
              form={form}
              setForm={setForm}
              problems={problems}
              classIds={classIds}
              classLabel={classLabel}
              names={names}
              loadedAt={loadedAt}
              busy={busy}
              error={error}
              dirty={dirty}
              willBeOn={willBeOn}
              onRefresh={load}
              onCancel={cancelChanges}
              onSave={saveSettings}
              onDisplay={() => setDisplay(true)}
              canDisplay={displayEntries.length > 0}
            />
          )}
        </div>
      )}

      {display && (
        <PasswordDisplay
          title={quiz.title}
          entries={displayEntries}
          closesAt={status === 'active' ? saved?.expires_at : null}
          onClose={() => setDisplay(false)}
        />
      )}
    </div>
  )
}

/** A password input with its show/hide eye inside the field. */
function PasswordField({ label, value, onChange, shown, onToggle, invalid, placeholder = '4 to 64 characters' }) {
  return (
    <span style={{ position: 'relative', display: 'flex', flex: '1 1 220px', minWidth: 0 }}>
      <input
        aria-label={label}
        type={shown ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={invalid ? 'true' : undefined}
        className="ak-input"
        style={{ height: 42, width: '100%', border: `1px solid ${invalid ? red : FIELD_LINE}`, borderRadius: 10, padding: '0 44px 0 12px', fontSize: 15, ...mono, letterSpacing: shown ? '0.08em' : '0.04em', color: ink, background: '#FFFFFF' }}
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label={shown ? 'Hide password' : 'Show password'}
        title={shown ? 'Hide password' : 'Show password'}
        style={{ position: 'absolute', right: 4, top: 4, width: 34, height: 34, border: 0, background: 'none', color: MUTED, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
      >
        {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </span>
  )
}

function CheckRow({ label, hint, checked, onChange, disabled = false, children }) {
  return (
    <div style={{ padding: '12px 0', borderTop: '1px solid #EEF0F4' }}>
      <label className="flex items-start gap-3" style={{ cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1 }}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ width: 17, height: 17, marginTop: 2, accentColor: navy, flexShrink: 0 }} />
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: ink }}>{label}</span>
          {hint && <span style={{ display: 'block', ...hintText, marginTop: 2 }}>{hint}</span>}
        </span>
      </label>
      {children && <div style={{ margin: '8px 0 0 29px' }}>{children}</div>}
    </div>
  )
}

/**
 * The opened card. Presentational: every change goes through `setForm` and
 * nothing is sent until `onSave`. Exported so its states can be rendered in a
 * test without a server.
 */
export function QuizPasswordBody({
  saved, form, setForm, problems, classIds, classLabel, names = {}, loadedAt = 0, busy = false,
  error = null, dirty = false, willBeOn = false, onRefresh, onCancel, onSave, onDisplay, canDisplay = false,
}) {
  const [shown, setShown] = useState({})
  const [fullLog, setFullLog] = useState(false)
  const toggleShown = (key) => setShown((s) => ({ ...s, [key]: !s[key] }))
  const patch = (changes) => setForm((f) => ({ ...f, ...changes }))
  const setClassPassword = (id, value) => setForm((f) => ({ ...f, class_passwords: { ...f.class_passwords, [id]: value } }))

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success('Password copied.')
    } catch {
      toast.error('Could not copy it. Show the password and copy it by hand.')
    }
  }

  const log = summarizePasswordLog(saved.log ?? [], loadedAt)
  const entries = saved.log ?? []
  const gridRows = log.rows.slice(0, GRID_ROWS)
  const status = passwordStatus(saved, loadedAt)
  const savedPassword = saved.password ?? ''
  const unsavedShared = form.password.trim() !== savedPassword

  let expiryLine = null
  if (form.expire) {
    if (!saved.required && !willBeOn) expiryLine = 'The clock starts when you turn the password on.'
    else if (saved.expire_minutes && saved.expires_at && Number(form.expire_minutes) === saved.expire_minutes) {
      expiryLine = status === 'expired' ? `Entry closed ${when(saved.expires_at)}.` : `Entry closes ${when(saved.expires_at)}.`
    } else expiryLine = `Entry closes ${minutesLabel(Number(form.expire_minutes)).toLowerCase()} after you save.`
  }

  return (
    <div className="flex flex-col gap-5" style={{ padding: '16px 18px 0' }}>
      {error && <p role="alert" style={{ fontSize: 13, color: red, margin: 0 }}>{error}</p>}

      <div className="flex flex-col gap-2">
          <span style={{ fontSize: 12.5, fontWeight: 700, color: ink }}>{form.per_class ? 'Shared Password' : 'Password'}</span>
          <div className="flex flex-wrap items-center gap-2">
            <PasswordField
              label="Quiz password"
              value={form.password}
              onChange={(v) => patch({ password: v })}
              shown={!!shown.shared}
              onToggle={() => toggleShown('shared')}
              invalid={!!problems?.password}
            />
            <button type="button" disabled={!savedPassword} onClick={() => copy(savedPassword)} title="Copies the saved password" className="disabled:cursor-not-allowed disabled:opacity-50" style={button}>
              <Copy className="h-4 w-4" /> Copy
            </button>
            <button type="button" onClick={() => { patch({ password: generateQuizPassword() }); setShown((s) => ({ ...s, shared: true })) }} style={button}>
              Generate New
            </button>
            <button type="button" disabled={!canDisplay} onClick={onDisplay} title="Shows the saved password large enough to read from the back of the room" className="disabled:cursor-not-allowed disabled:opacity-50" style={button}>
              Display Fullscreen
            </button>
          </div>
          <p style={{ ...hintText, color: problems?.password ? red : MUTED }}>
            {problems?.password
              ?? (unsavedShared && form.password.trim()
                ? 'Not saved yet. Students still need the saved password until you press Save Password Settings.'
                : form.per_class
                  ? 'Used by any class below that has no password of its own, such as a class you assign later.'
                  : 'Generate New makes one that is easy to read aloud, with no 0, O, 1, l or I.')}
          </p>
        </div>

      {form.per_class && (
        <div className="flex flex-col gap-2">
          <span style={{ fontSize: 12.5, fontWeight: 700, color: ink }}>Class Passwords</span>
          {classIds.length === 0 && <p style={{ ...hintText, color: red }}>Assign the quiz to a class first.</p>}
          {classIds.map((id) => {
            const value = form.class_passwords?.[id] ?? ''
            const savedValue = saved.class_passwords?.[id] ?? ''
            const problem = problems?.classes?.[id]
            return (
              <div key={id} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span style={{ flex: '0 0 170px', fontSize: 13, fontWeight: 700, color: ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={classLabel(id)}>{classLabel(id)}</span>
                  <PasswordField
                    label={`Password for ${classLabel(id)}`}
                    value={value}
                    onChange={(v) => setClassPassword(id, v)}
                    shown={!!shown[id]}
                    onToggle={() => toggleShown(id)}
                    invalid={!!problem}
                    placeholder={form.password.trim() || savedPassword ? 'Uses the shared password' : '4 to 64 characters'}
                  />
                  <button type="button" disabled={!savedValue} onClick={() => copy(savedValue)} aria-label={`Copy the password for ${classLabel(id)}`} title="Copies the saved password" className="disabled:cursor-not-allowed disabled:opacity-50" style={{ ...button, width: 38, padding: 0 }}>
                    <Copy className="h-4 w-4" />
                  </button>
                  <button type="button" onClick={() => { setClassPassword(id, generateQuizPassword()); setShown((s) => ({ ...s, [id]: true })) }} style={button}>
                    Generate New
                  </button>
                </div>
                {problem && <p style={{ ...hintText, color: red, marginLeft: 178 }}>{problem}</p>}
              </div>
            )
          })}
          <p style={hintText}>Each class enters only its own password. A password from one class does not open the quiz in another.</p>
        </div>
      )}

      <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: '12px 14px 2px', background: '#FAFBFD' }}>
        <h3 style={sectionTitle}>Security & Class Settings</h3>
        <p style={{ ...hintText, margin: '2px 0 4px' }}>Saved with the password. A student never sees the password itself, only the box to type it in.</p>
        <CheckRow
          label="Require Password for Every Attempt"
          hint={form.every_attempt
            ? 'Each new attempt asks for the password again, so a retake cannot start on an old entry.'
            : 'Students type it once. A retake starts without it until you change the password.'}
          checked={form.every_attempt}
          onChange={(v) => patch({ every_attempt: v })}
        />
        <CheckRow
          label="Set a Unique Password per Class Section"
          hint={classIds.length < 2
            ? 'For a quiz assigned to more than one class. The shared password is kept for when you switch back.'
            : 'Each class gets its own password. The shared password is kept for when you switch back.'}
          checked={form.per_class}
          disabled={classIds.length < 2 && !form.per_class}
          onChange={(v) => patch({ per_class: v })}
        >
          {form.per_class && classIds.length > 0 && (
            <span className="flex flex-wrap gap-1.5">
              {classIds.map((id) => (
                <span key={id} style={{ fontSize: 11.5, fontWeight: 700, padding: '3px 9px', borderRadius: 999, background: '#EEF1F7', color: navy }}>{classLabel(id)}</span>
              ))}
            </span>
          )}
        </CheckRow>
        <CheckRow
          label="Auto-Expire Password After"
          hint="New entries are refused once it closes. Students already let in carry on."
          checked={form.expire}
          onChange={(v) => patch({ expire: v, restart_expiry: false })}
        >
          <span className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Close password entry after"
              disabled={!form.expire}
              value={form.expire ? String(form.expire_minutes) : 'never'}
              onChange={(e) => patch({ expire_minutes: Number(e.target.value), restart_expiry: false })}
              className="ak-input disabled:opacity-60"
              style={{ height: 36, border: `1px solid ${FIELD_LINE}`, borderRadius: 9, padding: '0 10px', fontSize: 13, fontFamily: 'inherit', color: ink, background: '#FFFFFF' }}
            >
              {!form.expire && <option value="never">Never</option>}
              {[...new Set([...EXPIRY_CHOICES, Number(form.expire_minutes)])].sort((a, b) => a - b).map((m) => (
                <option key={m} value={String(m)}>{minutesLabel(m)}</option>
              ))}
            </select>
            {expiryLine && <span style={{ ...hintText, color: status === 'expired' && form.expire ? '#8A5A00' : MUTED }}>{expiryLine}</span>}
            {form.expire && saved.required && saved.expire_minutes && (
              <button type="button" onClick={() => patch({ restart_expiry: !form.restart_expiry })} aria-pressed={form.restart_expiry} style={linkButton}>
                {form.restart_expiry ? 'Restarts When You Save · Undo' : 'Restart Clock'}
              </button>
            )}
          </span>
        </CheckRow>
      </div>

      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 style={sectionTitle}>Access Tracking</h3>
          <span className="flex items-center gap-3" style={{ fontSize: 12.5, color: MUTED }}>
            <span>
              <strong style={{ color: green }}>{log.gotIn}</strong> unlocked · <strong style={{ color: log.wrongTries ? red : ink }}>{log.wrongTries}</strong> failed {log.wrongTries === 1 ? 'attempt' : 'attempts'}
            </span>
            <button type="button" disabled={busy} onClick={onRefresh} className="disabled:opacity-50" style={linkButton}>Refresh</button>
          </span>
        </div>
        {log.rows.length === 0 ? (
          <p style={{ ...hintText, marginTop: 6 }}>No one has entered it yet.</p>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8, marginTop: 8 }}>
            {gridRows.map((r) => {
              const badge = r.paused
                ? { text: 'Paused 15 Min', bg: '#FDECEA', fg: '#9B2C20' }
                : r.lastOk ? { text: 'Unlocked', bg: '#E3F4EC', fg: '#166534' } : { text: 'Failed', bg: '#FDECEA', fg: '#9B2C20' }
              return (
                <div key={r.student_id} data-testid="access-entry" style={{ border: '1px solid #EEF0F4', borderRadius: 10, padding: '9px 11px', background: '#FFFFFF', minWidth: 0 }}>
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ fontSize: 13, fontWeight: 700, color: ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{names[r.student_id] ?? 'A student'}</span>
                    <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 999, background: badge.bg, color: badge.fg, whiteSpace: 'nowrap' }}>{badge.text}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: MUTED, marginTop: 3 }}>
                    {r.class_id ? classLabel(r.class_id) : ''}
                    {r.wrongTries > 0 ? ` · ${r.wrongTries} wrong` : ''}
                  </div>
                  <div style={{ fontSize: 11.5, color: MUTED }}>{r.lastAt ? when(r.lastAt) : ''}</div>
                </div>
              )
            })}
          </div>
        )}
        {log.rows.some((r) => r.paused) && (
          <p style={{ ...hintText, marginTop: 6 }}>Five wrong tries in 15 minutes pause a student on this quiz. Give them the password, or they can try again after 15 minutes.</p>
        )}
        {entries.length > 0 && (
          <button type="button" onClick={() => setFullLog((v) => !v)} aria-expanded={fullLog} style={{ ...linkButton, marginTop: 8 }}>
            {fullLog ? 'Hide Full Log' : `View Full Log (${entries.length})`}
          </button>
        )}
        {fullLog && (
          <div style={{ overflowX: 'auto', marginTop: 6 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {['Student', 'Class', 'Result', 'When'].map((h) => (
                    <th key={h} style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: MUTED, textAlign: 'left', padding: '0 10px 6px 0' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries.map((e, i) => (
                  <tr key={`${e.student_id}-${e.at}-${i}`}>
                    <td style={{ fontSize: 13, fontWeight: 700, color: ink, padding: '7px 10px 7px 0', borderTop: '1px solid #EEF0F4' }}>{names[e.student_id] ?? 'A student'}</td>
                    <td style={{ fontSize: 13, color: MUTED, padding: '7px 10px 7px 0', borderTop: '1px solid #EEF0F4' }}>{e.class_id ? classLabel(e.class_id) : ''}</td>
                    <td style={{ fontSize: 13, fontWeight: 700, color: e.ok ? green : red, padding: '7px 10px 7px 0', borderTop: '1px solid #EEF0F4' }}>{e.ok ? 'Unlocked' : 'Failed'}</td>
                    <td style={{ fontSize: 13, color: MUTED, padding: '7px 10px 7px 0', borderTop: '1px solid #EEF0F4', whiteSpace: 'nowrap' }}>{when(e.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3" style={{ borderTop: `1px solid ${LINE}`, margin: '0 -18px', padding: '12px 18px', background: '#FAFAF6' }}>
        <p style={{ ...hintText, flex: '1 1 220px' }}>Changing the password or these settings never touches attempts or scores.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !dirty} onClick={onCancel} className="disabled:cursor-not-allowed disabled:opacity-50" style={button}>Cancel Changes</button>
          <button type="button" disabled={busy || !dirty || !!problems} onClick={onSave} className="disabled:cursor-not-allowed disabled:opacity-50" style={primary}>
            {busy ? 'Saving…' : 'Save Password Settings'}
          </button>
          <button type="button" disabled={!canDisplay} onClick={onDisplay} className="disabled:cursor-not-allowed disabled:opacity-50" style={{ ...button, border: 0, background: gold, color: navy }}>
            Display to Class
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * The saved password(s), large enough to read from the back of a classroom.
 * Asks the browser for fullscreen; Escape or Close returns to the page.
 */
export function PasswordDisplay({ title, entries, closesAt = null, onClose }) {
  const { overlayProps, panelProps, panelRef } = useDialogBehavior(onClose, { label: 'Quiz password for the class' })
  useEffect(() => {
    const el = panelRef?.current
    el?.requestFullscreen?.().catch(() => {})
    return () => {
      if (typeof document !== 'undefined' && document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    }
  }, [panelRef])
  const single = entries.length === 1 && !entries[0].label
  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(8,20,45,0.92)' }}>
      <div {...panelProps} style={{ position: 'absolute', inset: 0, background: navy, color: '#FAFAF6', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 32, overflow: 'auto' }}>
        <button type="button" onClick={onClose} aria-label="Close" style={{ position: 'absolute', top: 18, right: 18, ...button, background: 'rgba(255,255,255,0.1)', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.25)' }}>
          <X className="h-4 w-4" /> Close
        </button>
        <div style={{ ...mono, fontSize: 13, letterSpacing: '0.18em', textTransform: 'uppercase', color: gold }}>Quiz Password</div>
        <div style={{ fontSize: 'clamp(18px, 2.6vw, 30px)', fontWeight: 700, marginTop: 8, textAlign: 'center' }}>{title}</div>
        {single ? (
          <div style={{ ...mono, fontSize: 'clamp(56px, 12vw, 180px)', fontWeight: 700, letterSpacing: '0.12em', marginTop: 24, wordBreak: 'break-all', textAlign: 'center' }}>{entries[0].password}</div>
        ) : (
          <div style={{ display: 'grid', gap: 18, marginTop: 28, width: 'min(100%, 1000px)' }}>
            {entries.map((e) => (
              <div key={e.label} className="flex flex-wrap items-baseline justify-between gap-4" style={{ borderBottom: '1px solid rgba(255,255,255,0.15)', paddingBottom: 12 }}>
                <span style={{ fontSize: 'clamp(18px, 2.4vw, 30px)', fontWeight: 700 }}>{e.label}</span>
                <span style={{ ...mono, fontSize: 'clamp(36px, 6vw, 88px)', fontWeight: 700, letterSpacing: '0.1em' }}>{e.password}</span>
              </div>
            ))}
          </div>
        )}
        {closesAt && <div style={{ fontSize: 16, color: 'rgba(250,250,246,0.75)', marginTop: 28 }}>Entry closes {when(closesAt)}</div>}
      </div>
    </div>
  )
}
