import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/context/useAuth'
import { schoolApprovedUnpaid } from '@/lib/schoolStatus'
import AuthLayout, { AuthNotice } from '@/components/AuthLayout'
import SignOutButton from '@/components/SignOutButton'
import { ink, muted, line } from '@/theme'

/**
 * Where a member of a school that was approved but has not paid for the year
 * lands (T-82, Option C). Since 2026-12-10 (owner) the school's admin no
 * longer stops here: they open their own dashboard, greyed out and locked,
 * and pay from its Subscription tab (routes/admin). An admin arriving here
 * anyway -- an old bookmark, or a payment return from a backend that still
 * sends checkouts here -- is sent there, keeping the checkout reference so the
 * Subscription tab can confirm the payment. Everyone else waits on them.
 */
const CHECKOUT_PARAMS = ['checkout_ref', 'checkout_cancelled']

function subscriptionTabWith(search) {
  const from = new URLSearchParams(search)
  const to = new URLSearchParams({ tab: 'subscription' })
  for (const key of CHECKOUT_PARAMS) if (from.has(key)) to.set(key, from.get(key))
  return `/admin?${to}`
}

export default function PayToActivate() {
  const { profile, school, isSuperAdmin } = useAuth()
  const { search } = useLocation()
  const gated = schoolApprovedUnpaid(school, isSuperAdmin)
  // A payment can land before the return does, so a returning admin is
  // forwarded even once the school no longer reads approved_unpaid.
  const returningAdmin = profile?.role === 'admin' && !isSuperAdmin && new URLSearchParams(search).has('checkout_ref')

  if (returningAdmin || (gated && profile?.role === 'admin')) return <Navigate to={subscriptionTabWith(search)} replace />
  if (!gated) return <Navigate to="/portal" replace />

  return (
    <AuthLayout
      title="Your school is almost ready"
      subtitle={`${school?.name ?? 'Your school'} is approved. Its administrator pays for the school year, then the dashboard opens for everyone.`}
    >
      <div style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 20, padding: 'clamp(20px, 4vw, 36px)' }}>
        <AuthNotice>
          Your school’s administrator pays for the year — nothing to do here. Ask them to sign in
          and finish this step.
        </AuthNotice>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 28, paddingTop: 20, borderTop: `1px solid ${line}` }}>
          <p style={{ fontSize: 12.5, color: muted, margin: 0, lineHeight: 1.5 }}>
            Signed in as <strong style={{ color: ink }}>{profile?.login_id ?? profile?.email}</strong>.
          </p>
          <SignOutButton />
        </div>
      </div>
    </AuthLayout>
  )
}
