import { useState } from 'react'
// TEMPORARY dev helper — remove this import and the <DevQuickLogin /> below
// when the seeded test accounts are no longer needed.
import DevQuickLogin from '@/components/DevQuickLogin'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import {
  signInWithEmailAndPassword,
  setPersistence,
  updatePassword,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth'
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { auth, db } from '@/lib/firebase'
import { api } from '@/lib/api'
import { toAuthEmail, wrongCredentialMessage } from '@/lib/logins'
import { passwordError } from '@/lib/validation'
import { useAuth } from '@/context/useAuth'
import AuthLayout, {
  SubmitButton,
  EyeToggle,
  AuthError,
  AuthNotice,
} from '@/components/AuthLayout'
import { authInputStyle, authLabelStyle } from '@/components/authStyles'
import { navy, ink } from '@/theme'
import PasswordChecklist, { PASSWORD_REQUIREMENTS } from '@/components/PasswordChecklist'

/* T-201 (maykel_64440-301) / T-234 (maykel_64440-321): lifted to components/
   for shared use across login, reset-password, and admin password reset prompts. */
export { PasswordChecklist, PASSWORD_REQUIREMENTS }

const FRIENDLY_ERRORS = {
  'auth/user-not-found': 'No account found with that email or login ID.',
  'auth/too-many-requests': 'Too many attempts. Try again in a few minutes.',
  'auth/invalid-email': 'That email or login ID is not valid.',
  // Deactivate (admin Users tab, solo teacher's Student accounts) disables the
  // Firebase user; unmapped, the student only saw the generic line below.
  // T-256: a declined school registration lands here too.
  'auth/user-disabled': 'This account has been deactivated. If your school registration was declined, you can register again with a different email. Otherwise, ask your teacher or school to reactivate it.',
}

/* "Incorrect login or password." is true and useless: it never says WHICH
   credential this account signs in with, and the two kinds of account here
   have different ones. Both reported lock-outs were exactly that, from
   opposite sides. The wording lives in lib/logins.js beside toAuthEmail —
   the same module decides what an identifier IS, and it is reachable from
   logins.test.js, which a message defined in this route file was not. */
const WRONG_CREDENTIAL = new Set(['auth/invalid-credential', 'auth/wrong-password'])

function signInError(code, identifier) {
  if (WRONG_CREDENTIAL.has(code)) return wrongCredentialMessage(identifier)
  return FRIENDLY_ERRORS[code] ?? 'Sign in failed. Please try again.'
}

/* The page's two stages. An account still on its staff-issued password
   (is_temp_password on the profile) does not leave the login page to replace
   it: the form expands in place — new password + confirm appear below the
   sign-in inputs — and the next submit walks straight to the dashboard.
   Owner's call (2026-08-27): inline here, not a separate screen; the
   /change-password route stays only as the portal gate's fallback for
   sessions that signed in some other way. */
const SIGN_IN = 'sign_in'
const NEW_PASSWORD = 'new_password'

/* T-156 (andecobs-222): a visitor who already has a session should not be
   shown the sign-in form at all -- typing /login, or pressing Back after
   signing in, would otherwise land on a live form that happily signs them
   in again, which is what made the report a loop rather than a stale page.
   Gated to SIGN_IN only: once NEW_PASSWORD is showing, the account IS
   signed in on purpose (handleSignIn put it there to finish the staff-issued
   password), and bouncing it to /portal mid-flow would hand that teacher to
   ProtectedRoute's own temp-password gate instead of this screen --
   /change-password, not here, a regression on what T-01's gate was built to
   avoid. Waits past 'loading' so a genuinely signed-out visitor is never
   flashed through a redirect first. Exported so the NEW_PASSWORD safety case
   is a plain unit test rather than needing a mounted form and a submit event
   this repo's test setup cannot drive (no jsdom). */
export function shouldRedirectSignedInVisitor(stage, status) {
  return stage === SIGN_IN && status !== 'loading' && status !== 'signed_out'
}

export default function Login() {
  const navigate = useNavigate()
  const { markPasswordChanged, status } = useAuth()
  const [stage, setStage] = useState(SIGN_IN)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState(null)
  // A page that sends someone here to sign in may say why (register.jsx's
  // SCHOOL_COVERED_NOTICE).
  const location = useLocation()
  const [notice, setNotice] = useState(location.state?.notice ?? null)
  const [submitting, setSubmitting] = useState(false)

  const settingPassword = stage === NEW_PASSWORD

  async function handleSignIn() {
    // "Keep me signed in" → persist across browser restarts; otherwise the
    // session is cleared when the tab/browser closes.
    await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
    // Issued logins (snhs-789012) get the internal suffix appended here —
    // people type only the prefix-and-digits form the school gave them.
    await signInWithEmailAndPassword(auth, toAuthEmail(email), password)

    /* Still on the password staff issued? Expand instead of navigating. Read
       the flag directly rather than waiting on the auth context — the context
       loads the profile on its own schedule, and this decision is needed now.
       If the read fails, proceed to the portal: its gate re-checks the flag
       and falls back to /change-password, so nothing is lost but the nicety. */
    let onTempPassword = false
    try {
      const snap = await getDoc(doc(db, 'users', auth.currentUser.uid))
      onTempPassword = snap.data()?.is_temp_password === true
    } catch { /* gate handles it */ }

    if (onTempPassword) {
      setStage(NEW_PASSWORD)
      setNotice(
        'Your account was set up for you, so the password you just used is not yours yet. ' +
          'Choose a new one to continue to your dashboard.',
      )
      return
    }
    navigate('/portal', { replace: true })
  }

  async function handleSetPassword() {
    const problem =
      passwordError(newPassword) ||
      (newPassword === confirmPassword ? '' : 'The two passwords do not match.') ||
      (newPassword === password
        ? 'Your new password must be different from the one you were given.'
        : '')
    if (problem) throw Object.assign(new Error(problem), { friendly: true })

    // Change initial password through the server endpoint so that
    // the must_change_password custom claim is lifted by the Admin SDK.
    await api('/api/auth/initial-password', {
      method: 'POST',
      body: { new_password: newPassword, confirm_password: confirmPassword },
    })
    // Force refresh token so the lifted claim takes effect immediately in memory.
    try {
      await auth.currentUser?.getIdToken?.(true)
    } catch {
      // Firebase Admin SDK revokes existing refresh tokens when updating a password.
      // Re-authenticate silently with the new password so the session is refreshed cleanly.
      try {
        await signInWithEmailAndPassword(auth, toAuthEmail(email), newPassword)
      } catch { /* proceed if user doc already updated */ }
    }
    markPasswordChanged()
    navigate('/portal', { replace: true })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    if (!settingPassword) setNotice(null)
    setSubmitting(true)
    try {
      if (settingPassword) await handleSetPassword()
      else await handleSignIn()
    } catch (err) {
      if (err.friendly) setError(err.message)
      else if (settingPassword) {
        setError(
          err.code === 'auth/weak-password'
            ? 'That password is too easy to guess. Try a longer one, or mix in numbers.'
            : err.code === 'auth/requires-recent-login'
              ? 'Your sign-in expired. Reload the page and sign in again to set your password.'
              : 'Could not set the new password. Check your connection and try again.',
        )
      } else {
        setError(signInError(err.code, email.trim()))
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (shouldRedirectSignedInVisitor(stage, status)) {
    return <Navigate to="/portal" replace />
  }

  return (
    <AuthLayout title="Welcome!" subtitle="Sign in to your ActivKlass account." dotBackground>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {!settingPassword && (
          <DevQuickLogin
            disabled={submitting}
            onPick={(a) => { setEmail(a.email); setPassword(a.password); setError(null); setNotice(null) }}
          />
        )}

        {error && <AuthError>{error}</AuthError>}
        {notice && <AuthNotice>{notice}</AuthNotice>}

        <div>
          <label htmlFor="login-email" style={authLabelStyle}>Email/Login ID</label>
          <input
            id="login-email"
            className="ak-input"
            type="text"
            required
            disabled={settingPassword}
            autoComplete="username"
            placeholder="Enter your email or login ID"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{ ...authInputStyle, opacity: settingPassword ? 0.6 : 1 }}
          />
        </div>

        {/* T-201 (owner decision (b)): the temporary password just typed on
            the sign-in step above is not shown again here -- it served its
            purpose getting here, and `handleSetPassword`'s own guard against
            reusing it (below) reads the `password` state directly, not this
            field, so hiding the input changes nothing about what gets
            checked at submit. */}
        {!settingPassword && (
          <div>
            <div className="flex items-center justify-between" style={{ marginBottom: 8 }}>
              <label htmlFor="login-password" style={{ fontSize: 13, fontWeight: 600, color: ink }}>
                Password
              </label>
              <Link
                to="/forgot-password"
                className="transition hover:opacity-70"
                style={{ fontSize: 12, fontWeight: 600, color: navy, textDecoration: 'none' }}
              >
                Forgot your password?
              </Link>
            </div>
            <div style={{ position: 'relative' }}>
              <input
                id="login-password"
                className="ak-input"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ ...authInputStyle, paddingRight: 46 }}
              />
              <EyeToggle shown={showPassword} onToggle={() => setShowPassword((s) => !s)} />
            </div>
          </div>
        )}

        {settingPassword && (
          <>
            <div>
              <label htmlFor="login-new-password" style={authLabelStyle}>New Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="login-new-password"
                  className="ak-input"
                  type={showNew ? 'text' : 'password'}
                  required
                  autoFocus
                  autoComplete="new-password"
                  placeholder="Enter new password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  style={{ ...authInputStyle, paddingRight: 46 }}
                />
                <EyeToggle shown={showNew} onToggle={() => setShowNew((s) => !s)} />
              </div>
              <PasswordChecklist value={newPassword} />
            </div>

            <div>
              <label htmlFor="login-confirm-password" style={authLabelStyle}>Confirm New Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="login-confirm-password"
                  className="ak-input"
                  type={showConfirm ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  style={{ ...authInputStyle, paddingRight: 46 }}
                />
                <EyeToggle shown={showConfirm} onToggle={() => setShowConfirm((s) => !s)} />
              </div>
            </div>
          </>
        )}

        {!settingPassword && (
          <label className="flex cursor-pointer items-center gap-2.5 select-none" style={{ marginTop: -4 }}>
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              style={{ width: 18, height: 18, accentColor: navy, cursor: 'pointer', margin: 0 }}
            />
            <span style={{ fontSize: 13, color: '#3A4A6B', fontWeight: 500 }}>Keep me signed in on this device</span>
          </label>
        )}

        <SubmitButton type="submit" disabled={submitting} aria-busy={submitting}>
          {submitting
            ? settingPassword ? 'Setting password…' : 'Signing in…'
            : settingPassword ? 'Set Password and Continue' : 'Sign in'}
        </SubmitButton>

        {/* T-114: registration used to be explained in two lines here — one
            naming the teacher path, one routing a parent to the mobile app
            instead, because a parent's account is made there (with the link
            code from their child's Profile), never on the web. That second
            line is now redundant: /register itself offers a Parent card
            (step 1) that leads straight to the install QR, so this link no
            longer needs to cover for a sign-up form with no parent path. */}
        {!settingPassword && (
          <div style={{ textAlign: 'center', marginTop: 4, fontSize: 14, color: '#6A7A95' }}>
            <Link to="/register" className="transition hover:opacity-70" style={{ fontWeight: 700, color: navy }}>
              Create an Account
            </Link>
          </div>
        )}
      </form>
    </AuthLayout>
  )
}
