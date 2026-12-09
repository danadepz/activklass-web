import { useEffect, useId, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/context/useAuth'
import { schoolApprovedUnpaid } from '@/lib/schoolStatus'
import {
  fetchRegistrationPolicy, fetchSubscription, recordTermsAcceptance, startCheckout,
  updateInitialSetup, useCheckoutReturn,
} from '@/lib/subscription'
import { followPayment } from '@/lib/subscriptionPayment'
import SubscriptionQuoteReview from '@/components/SubscriptionQuoteReview'
import PaymentSuccessModal from '@/components/subscription/PaymentSuccessModal'
import AuthLayout, { AuthNotice } from '@/components/AuthLayout'
import SignOutButton from '@/components/SignOutButton'
import Button from '@/components/ui/Button'
import { ink, muted, line, navy, red } from '@/theme'

/**
 * Where an admin whose school was approved but has not paid for the year
 * lands, in place of the real dashboard (T-82, Option C, 2026-09-26: a
 * superadmin confirms identity first, at no charge, and asks for money only
 * after that, from here).
 *
 * Owner decision 2026-12-06:
 *   - the seats and the payment option (Full or 50%) chosen at registration
 *     are shown here already picked, and the admin may change either before
 *     paying -- no second approval; the Super Admin's Subscribers list shows
 *     the new amount;
 *   - there is no payment gateway: Pay Now records the payment and opens the
 *     school at once, a "Payment Confirmed" popup says so, and its Confirm
 *     signs the admin out so they sign in again to the dashboard (the session
 *     still holds the school as "approved, not paid").
 *
 * If the gateway is ever switched back on server-side, Pay Now answers with a
 * checkout URL instead and the browser goes there, as before;
 * `useCheckoutReturn` still reads a cancelled checkout's return trip.
 */
export default function PayToActivate() {
  const { profile, school, isSuperAdmin, refreshProfile, logout } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const paymentReturn = useCheckoutReturn(school?.id)
  const [paid, setPaid] = useState(null)
  const [signingOut, setSigningOut] = useState(false)

  // Nothing to wait for here: not in a school, or the school has since been
  // activated (or suspended, which owns its own screen).
  const gated = schoolApprovedUnpaid(school, isSuperAdmin)
  const isAdmin = profile?.role === 'admin'

  const { data, isLoading, isError } = useQuery({
    queryKey: ['subscription', school?.id],
    queryFn: () => fetchSubscription(school.id),
    enabled: gated && !!school?.id,
    retry: false,
  })
  const subscription = data?.subscription

  const mut = useMutation({
    mutationFn: async ({ pricingVersion, totalPhp, termsVersion, paymentOption }) => {
      let termsAcceptanceId
      if (termsVersion) {
        const record = await recordTermsAcceptance(school.id, { termsVersion })
        termsAcceptanceId = record.acceptance_id
      }
      return startCheckout(school.id, {
        quoteReviewed: true,
        pricingVersion,
        quoteTotalPhp: totalPhp,
        termsVersion,
        termsAcceptanceId,
        paymentOption,
      })
    },
    // A refusal is shown inside the confirm popup (SubscriptionQuoteReview).
    onSuccess: (res) => followPayment(res, (answer) => setPaid({ ...answer.payment, reference: answer.reference })),
  })

  // A payment confirmed somewhere else (another tab, or a gateway payment
  // reconciled on read) flips the school to active server-side: re-read the
  // profile and go to the dashboard. Not while "Payment Confirmed" is up --
  // that popup's own Confirm decides what happens next.
  useEffect(() => {
    if (!paid && gated && subscription && subscription.status !== 'approved_unpaid') {
      refreshProfile().then(() => navigate('/portal', { replace: true }))
    }
  }, [paid, gated, subscription, refreshProfile, navigate])

  async function confirmAndSignOut() {
    setSigningOut(true)
    try {
      await logout()
    } finally {
      navigate('/login', { replace: true })
    }
  }

  async function saveOption(paymentOption) {
    await updateInitialSetup(school.id, { paymentOption })
    queryClient.invalidateQueries({ queryKey: ['subscription', school.id] })
  }

  if (!gated && !paid) return <Navigate to="/portal" replace />

  return (
    <AuthLayout
      wide
      title="One step left — pay for the school year"
      subtitle={`${school?.name ?? 'Your school'} is approved. Paying for the year opens the dashboard for everyone.`}
    >
      <div style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 20, padding: 'clamp(20px, 4vw, 36px)' }}>
        {paymentReturn.state === 'checking' && (
          <div style={{ marginBottom: 16 }}>
            <AuthNotice><strong>Checking payment status with ActivKlass…</strong></AuthNotice>
          </div>
        )}
        {paymentReturn.state && paymentReturn.state !== 'checking' && paymentReturn.state !== 'paid' && (
          <div style={{ marginBottom: 16 }}><AuthNotice>{
            paymentReturn.state === 'expired'
              ? 'The payment provider reports that this checkout expired. You may start a new checkout.'
              : paymentReturn.state === 'attempt_failed'
                ? 'The provider reported a failed payment attempt. Payment is not confirmed; the checkout may still be retryable.'
                : paymentReturn.state === 'unverified_return'
                  ? 'The browser returned from checkout without a payment reference. The payment outcome is unverified.'
                  : 'Payment remains unconfirmed by the server. Refresh this page before assuming it succeeded.'
          }</AuthNotice></div>
        )}
        <AuthNotice>
          <strong>You’re approved.</strong> The ActivKlass team has reviewed your request. Check the
          seats and the payment option you chose when you registered — you can still change them —
          then pay for the school year. Once it is paid, you and every teacher and student you add
          can sign in and use the dashboard.
        </AuthNotice>

        {isLoading ? (
          <p style={{ fontSize: 13.5, color: muted, margin: '16px 0 0' }}>Checking your subscription…</p>
        ) : isError ? (
          <p style={{ fontSize: 13.5, color: muted, margin: '16px 0 0' }}>
            Could not load your subscription. Refresh this page to try again.
          </p>
        ) : isAdmin ? (
          <>
            {subscription ? (
              <SeatsCard schoolId={school.id} subscription={subscription} disabled={mut.isPending || Boolean(paid)} />
            ) : null}
            <SubscriptionQuoteReview
              ownerId={school.id}
              disabled={mut.isPending}
              initialOption={subscription?.selected_payment_option}
              onOptionChange={saveOption}
              onContinue={(quote, paymentOption) => mut.mutateAsync({ pricingVersion: quote.pricing_version, totalPhp: quote.total_contract_php, termsVersion: quote.terms?.available ? quote.terms.version : undefined, paymentOption })}
            />
          </>
        ) : (
          <p style={{ fontSize: 13.5, color: muted, margin: '16px 0 0', lineHeight: 1.5 }}>
            Your school’s administrator pays for the year — nothing to do here. Ask them to sign in
            and finish this step.
          </p>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 28, paddingTop: 20, borderTop: `1px solid ${line}` }}>
          <p style={{ fontSize: 12.5, color: muted, margin: 0, lineHeight: 1.5 }}>
            Signed in as <strong style={{ color: ink }}>{profile?.login_id ?? profile?.email}</strong>.
          </p>
          <SignOutButton />
        </div>
      </div>

      <PaymentSuccessModal
        open={Boolean(paid)}
        payment={paid}
        signOutAfter
        busy={signingOut}
        onConfirm={confirmAndSignOut}
      />
    </AuthLayout>
  )
}

const seatInput = {
  width: '100%', padding: '10px 12px', fontSize: 15, fontWeight: 700, color: navy,
  border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, fontVariantNumeric: 'tabular-nums',
}

/**
 * The seats the school chose at registration, and a way to change them before
 * paying. Bounds come from the active registration policy, the same limits the
 * server checks (POST /initial-setup). Saving re-reads the quote below it.
 */
function SeatsCard({ schoolId, subscription, disabled }) {
  const queryClient = useQueryClient()
  const teacherId = useId()
  const perTeacherId = useId()
  const limits = subscription.limits || {}
  const teachers = limits.teacher_seats || 0
  const students = limits.student_seats || 0
  const perTeacher = teachers ? Math.round(students / teachers) : 0
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ teachers: String(teachers), perTeacher: String(perTeacher) })
  const [error, setError] = useState('')

  const policy = useQuery({
    queryKey: ['subscription-registration-policy'],
    queryFn: fetchRegistrationPolicy,
    staleTime: 5 * 60_000,
    retry: false,
    enabled: editing,
  })
  const bounds = policy.data?.registration_limits?.institution
  // A teacher count the Super Admin raised at approval (e.g. a college held to 20) is
  // this school's floor; the server refuses anything under it.
  const floor = subscription.minimum_teacher_seats || 0
  const tb = bounds?.teacher_seats && { ...bounds.teacher_seats, min: Math.max(bounds.teacher_seats.min, floor) }
  const sb = bounds?.students_per_teacher

  const save = useMutation({
    mutationFn: () => updateInitialSetup(schoolId, {
      teacherSeats: Number(form.teachers),
      studentsPerTeacher: Number(form.perTeacher),
    }),
    onSuccess: () => {
      setEditing(false)
      queryClient.invalidateQueries({ queryKey: ['subscription', schoolId] })
      queryClient.invalidateQueries({ queryKey: ['subscription-quote', schoolId] })
    },
    onError: (e) => setError(e.message || 'We could not save the seats. Try again.'),
  })

  function startEditing() {
    setForm({ teachers: String(teachers), perTeacher: String(perTeacher) })
    setError('')
    setEditing(true)
  }

  function submit(e) {
    e.preventDefault()
    setError('')
    if (Number(form.teachers) === teachers && Number(form.perTeacher) === perTeacher) {
      setEditing(false)
      return
    }
    save.mutate()
  }

  return (
    <section aria-label="Your seats" style={{ marginTop: 20, padding: '16px 18px', border: `1px solid ${line}`, borderRadius: 14, background: 'rgba(14,42,92,0.02)' }}>
      {!editing ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Your Seats</div>
            <div style={{ fontSize: 17, fontWeight: 700, color: navy, marginTop: 2 }}>
              {teachers.toLocaleString('en-PH')} teachers · {students.toLocaleString('en-PH')} students
            </div>
            <div style={{ fontSize: 12.5, color: muted, marginTop: 2 }}>
              {perTeacher.toLocaleString('en-PH')} students per teacher. Changing the seats changes the amount below.
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={startEditing} disabled={disabled}>Change Seats</Button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 10 }}>Change Your Seats</div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            <label htmlFor={teacherId} style={{ fontSize: 13, fontWeight: 600, color: ink }}>
              Teachers
              <input
                id={teacherId} type="number" required
                min={tb?.min} max={tb?.max} step={tb?.step}
                value={form.teachers}
                onChange={(e) => setForm((f) => ({ ...f, teachers: e.target.value }))}
                style={{ ...seatInput, marginTop: 6 }}
              />
            </label>
            <label htmlFor={perTeacherId} style={{ fontSize: 13, fontWeight: 600, color: ink }}>
              Students Per Teacher
              <input
                id={perTeacherId} type="number" required
                min={sb?.min} max={sb?.max} step={sb?.step}
                value={form.perTeacher}
                onChange={(e) => setForm((f) => ({ ...f, perTeacher: e.target.value }))}
                style={{ ...seatInput, marginTop: 6 }}
              />
            </label>
          </div>
          {tb && sb ? (
            <p style={{ fontSize: 12, color: muted, margin: '8px 0 0', lineHeight: 1.5 }}>
              Teachers from {tb.min} to {tb.max}{tb.step > 1 ? `, in steps of ${tb.step}` : ''}
              {floor ? ' (your minimum was set when your school was approved)' : ''}. Students per
              teacher from {sb.min} to {sb.max}{sb.step > 1 ? `, in steps of ${sb.step}` : ''}. No second approval
              is needed; ActivKlass sees the new amount.
            </p>
          ) : null}
          {error ? <p role="alert" style={{ margin: '8px 0 0', fontSize: 13, color: red }}>{error}</p> : null}
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
            <Button type="submit" size="sm" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save Seats'}</Button>
            <Button type="button" size="sm" variant="quiet" onClick={() => setEditing(false)} disabled={save.isPending}>Cancel</Button>
          </div>
        </form>
      )}
    </section>
  )
}
