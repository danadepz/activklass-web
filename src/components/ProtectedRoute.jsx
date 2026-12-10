import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../context/useAuth'
import { pendingSchoolAdmin, schoolApprovedUnpaid, schoolSuspended } from '../lib/schoolStatus'
import RouteFallback from './RouteFallback'

function FullScreenError({ children }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-100 px-6 text-center">
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          background: 'rgba(14,42,92,0.08)',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {/* Warning icon drawn in brand navy, no external dep */}
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
          <circle cx="11" cy="11" r="10" stroke="#0E2A5C" strokeWidth="1.6" />
          <line x1="11" y1="6.5" x2="11" y2="12.5" stroke="#0E2A5C" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="11" cy="15.5" r="1" fill="#0E2A5C" />
        </svg>
      </div>
      <p className="max-w-sm text-sm font-medium text-slate-600">{children}</p>
      <button
        onClick={() => window.location.reload()}
        className="rounded-lg px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110"
        style={{ background: '#0E2A5C' }}
      >
        Try again
      </button>
    </div>
  )
}

/**
 * Wrap routes that require a signed-in user; pass `roles` to restrict further,
 * or `superAdmin` for the developer console.
 *
 * `superAdmin` is checked against the Firebase custom claim rather than a role,
 * because an admin can write any users/{uid} document — a role string would be
 * self-grantable. This guard is convenience only: every /api/superadmin route
 * re-verifies the claim server-side, so hiding the UI is not the security
 * boundary.
 *
 * `allowTempPassword` opts a route out of the temporary-password gate below.
 * Only /change-password sets it — that is the screen the gate sends people to,
 * so gating it too would be a redirect loop.
 */
export default function ProtectedRoute({
  roles,
  superAdmin = false,
  allowTempPassword = false,
  allowUnverified = false,
  allowSuspended = false,
  allowApprovedUnpaid = false,
  allowPendingAdmin = false,
}) {
  const { status, profile, school, errorDetail, isSuperAdmin } = useAuth()

  if (status === 'loading') return <RouteFallback full />
  if (status === 'signed_out') return <Navigate to="/login" replace />
  if (status === 'not_registered') return <Navigate to="/register" replace />
  if (status === 'error') {
    return (
      <FullScreenError>
        {errorDetail ?? 'Something went wrong while loading your account. Please try again.'}
      </FullScreenError>
    )
  }
  /* An account an admin provisioned starts on a password an admin chose, and
     `is_temp_password` stays true until the holder replaces it themselves. Gate
     here rather than in the login redirect (which is where the mobile app does
     it) because a login redirect is only the first hop: a bookmark, a refresh
     or a pasted deep link all land straight on a screen without passing through
     it. Every protected route in App.jsx goes through this component, so this is
     the one place that covers all of them. It is a workflow gate, not a security
     boundary — firestore.rules is what actually decides what the account can
     read, and it does not care what password is on it. */
  if (!allowTempPassword && profile.is_temp_password) {
    return <Navigate to="/change-password" replace />
  }
  /* Same shape, second flag. A teacher who registered on their own carries
     `verification_status` from the moment the profile exists, and only a
     developer moves it to 'approved' (routes/superadmin/verifications). An
     admin-issued teacher never has the field, so the gate does not see them.
     Only /pending-verification opts out, for the same redirect-loop reason as
     above. Workflow gate, not security — see the note in that route. */
  if (!allowUnverified && awaitingVerification(profile)) {
    return <Navigate to="/pending-verification" replace />
  }
  /* Third gate, same shape: only /suspended opts out, for the same
     redirect-loop reason. Workflow gate, not security -- records stay
     readable under the rules; what stops is the app. */
  if (!allowSuspended && schoolSuspended(school, isSuperAdmin)) {
    return <Navigate to="/suspended" replace />
  }
  /* Fourth gate, same shape: a school a superadmin approved but that has not
     yet paid for its year (T-82, Option C — confirm identity first, ask for
     money second). Only /pay-to-activate opts out, for the same
     redirect-loop reason as the other three. The school's own admin is let
     through (owner, 2026-12-10): their dashboard opens greyed out and locked,
     and pays from its Subscription tab (routes/admin). Workflow gate, not
     security — firestore.rules do not care what this reads either. */
  if (!allowApprovedUnpaid && schoolApprovedUnpaid(school, isSuperAdmin) && profile.role !== 'admin') {
    return <Navigate to="/pay-to-activate" replace />
  }
  if (superAdmin && !isSuperAdmin) return <Navigate to="/portal" replace />
  /* Fifth gate: a school's representative waiting for approval (see
     pendingSchoolAdmin). Their profile is still a teacher, but the school
     they registered is not theirs to run until it is approved, so they see
     the admin console, view only, and not a teacher workspace. Only /admin
     opts in (allowPendingAdmin). Workflow gate, not security -- the profile
     is a teacher as far as the rules and the server are concerned, so
     nothing they can click on that screen can write as an admin. */
  if (pendingSchoolAdmin(profile)) {
    if (allowPendingAdmin) return <Outlet />
    if (roles?.includes('teacher')) return <Navigate to="/admin" replace />
  }
  if (roles && !roles.includes(profile.role)) return <Navigate to="/portal" replace />
  return <Outlet />
}

function awaitingVerification(profile) {
  const v = profile?.verification_status
  return profile?.role === 'teacher' && Boolean(v) && v !== 'approved'
}


/** Sends "/" to the right home page per role. */
export function RoleHomeRedirect() {
  const { status, profile, school, errorDetail, isSuperAdmin } = useAuth()
  if (status === 'loading') return <RouteFallback full />
  if (status === 'signed_out') return <Navigate to="/login" replace />
  if (status === 'not_registered') return <Navigate to="/register" replace />
  if (status === 'error') {
    return (
      <FullScreenError>
        {errorDetail ?? 'Something went wrong while loading your account. Please try again.'}
      </FullScreenError>
    )
  }
  // Still on the password staff issued: finish that before anything else.
  // Checked ahead of the super-admin branch so a developer account on a
  // temporary password is not waved past its own gate.
  if (profile.is_temp_password) return <Navigate to="/change-password" replace />
  if (awaitingVerification(profile)) return <Navigate to="/pending-verification" replace />
  if (schoolSuspended(school, isSuperAdmin)) return <Navigate to="/suspended" replace />
  if (schoolApprovedUnpaid(school, isSuperAdmin) && profile.role !== 'admin') return <Navigate to="/pay-to-activate" replace />
  // Developers land in the ops console. Checked before role, since we hold a
  // normal role too — the claim is what distinguishes us.
  if (isSuperAdmin) return <Navigate to="/superadmin" replace />
  // A school's representative waiting for approval: the admin console, view only.
  if (pendingSchoolAdmin(profile)) return <Navigate to="/admin" replace />
  const home = {
    teacher: '/teacher',
    admin: '/admin',
    student: '/student',
    parent: '/parent',
  }[profile.role]
  return <Navigate to={home ?? '/login'} replace />
}
