import { useEffect, useState } from 'react'
import { useAuth } from '@/context/useAuth'
import { schoolApprovedUnpaid } from '@/lib/schoolStatus'
import SubscriptionQuoteReview from '@/components/SubscriptionQuoteReview'
import InstallmentStatus from '@/components/subscription/InstallmentStatus'
import PaymentSuccessModal from '@/components/subscription/PaymentSuccessModal'
import SeatsCard from '@/components/subscription/SeatsCard'
import SubscriptionExpiry from '@/components/SubscriptionExpiry'
import { followPayment } from '@/lib/subscriptionPayment'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  confirmSeatIncrease, fetchMyOwnerId, fetchPlans, fetchStorageUsage, fetchSubscription,
  formatDecimalBytes, formatBytes, recordTermsAcceptance, startCheckout, startSeatIncreaseCheckout,
  toMillis, updateInitialSetup, useCheckoutReturn,
} from '@/lib/subscription'
import {
  fetchSchoolInvites, inviteTeacher, releaseMember, revokeInvite,
} from '@/lib/institution'
import { ink, muted, faint, green, red, gold, navy, line, serif, mono, blueText, goldDeep } from '@/theme'
import { School, GraduationCap, Layers, Plus, Send, Check } from '@/components/icons'
import { card, field, th, btnKey } from './ui'
import Notice from './Notice'
import CardHead from './CardHead'
import Button from '@/components/ui/Button'
import { confirmDialog } from '@/components/ui/dialogs'

const GB = 1_000_000_000

/**
 * The address already named on the "Verifying your account" hold screen
 * (`routes/pending-verification.jsx`) -- the one real, monitored inbox this
 * product points teachers to. Plan changes get refused with the same
 * "handled by ActivKlass support" sentence and deserve the same route.
 */
export const SUPPORT_EMAIL = 'activklassteam.2026@gmail.com'

/** T-172: the backend's plan-change refusal names support, not a way to reach it. */
export const isSupportOnlyError = (message) => /handled by ActivKlass support/i.test(message || '')

export function PlanChangeNotice({ error }) {
  if (!error) return null
  return (
    <Notice>
      {error}
      {isSupportOnlyError(error) && (
        <>
          {' '}Reach us at{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: navy, fontWeight: 600 }}>{SUPPORT_EMAIL}</a>.
        </>
      )}
    </Notice>
  )
}

function Meter({ label, used, total, unit, over, resourceType = 'seats', formatValue = (value) => value }) {
  const numericUsed = typeof used === 'number' ? used : null
  const numericTotal = typeof total === 'number' ? total : null
  const isOver = Boolean(over || (numericTotal != null && numericUsed != null && numericUsed > numericTotal))
  const overCount = isOver && numericUsed != null && numericTotal != null ? numericUsed - numericTotal : 0
  const available = numericTotal != null && numericUsed != null ? Math.max(0, numericTotal - numericUsed) : null
  const pct = numericTotal && numericUsed != null ? Math.round((numericUsed / numericTotal) * 100) : null
  const barPct = pct != null ? Math.min(100, pct) : null

  const isExhausted = isOver || (numericTotal != null && numericUsed != null && numericUsed === numericTotal)
  const isCritical = !isExhausted && pct != null && pct >= 90
  const isWarning = !isExhausted && !isCritical && pct != null && pct >= 80

  const barColor = isOver ? '#D97706' : isExhausted ? '#EA580C' : isCritical ? '#EA580C' : isWarning ? '#D97706' : green
  const amberTone = '#B45309'

  const secondaryLabel = isOver
    ? `${overCount} over plan`
    : available != null
      ? `${formatValue(available)}${unit ? ` ${unit}` : ''} available`
      : null

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: ink }}>{label}</span>
        <span style={{ fontSize: 12.5, color: isOver || isExhausted ? amberTone : isCritical ? '#EA580C' : muted, fontVariantNumeric: 'tabular-nums' }}>
          <strong>{formatValue(used)}{unit ? ` ${unit}` : ''}</strong> of {total == null ? 'unlimited' : `${formatValue(total)}${unit ? ` ${unit}` : ''}`} used
          {secondaryLabel && (
            <span style={{ fontSize: 11.5, marginLeft: 6, color: isOver ? amberTone : muted, fontWeight: isOver ? 600 : 400 }}>
              ({secondaryLabel})
            </span>
          )}
        </span>
      </div>

      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={numericUsed ?? 0}
        aria-valuemin={0}
        aria-valuemax={numericTotal ?? 100}
        aria-valuetext={secondaryLabel ? `${formatValue(used)} of ${total ?? 'unlimited'}, ${secondaryLabel}` : `${formatValue(used)} of ${total ?? 'unlimited'}`}
        style={{ height: 8, borderRadius: 99, background: 'rgba(14,42,92,0.08)', overflow: 'hidden' }}
      >
        {barPct != null && (
          <div style={{ width: `${barPct}%`, height: '100%', background: barColor, transition: 'width .25s' }} />
        )}
      </div>

      {isWarning && (
        <div style={{ fontSize: 11.5, color: '#B45309', marginTop: 5, lineHeight: 1.4 }}>
          <strong>80% capacity reached:</strong> Approaching plan limit. All active learners and classes remain fully operational.
        </div>
      )}

      {isCritical && (
        <div style={{ fontSize: 11.5, color: '#EA580C', marginTop: 5, lineHeight: 1.4, fontWeight: 600 }}>
          <strong>90% capacity reached:</strong> High utilization. Consider expanding capacity soon.
        </div>
      )}

      {isOver && (
        <div style={{
          fontSize: 11.5,
          color: amberTone,
          background: 'rgba(217, 119, 6, 0.08)',
          border: '1px solid rgba(217, 119, 6, 0.25)',
          borderRadius: 8,
          padding: '8px 12px',
          marginTop: 6,
          lineHeight: 1.4,
        }}>
          <strong>Over plan limit ({pct}% used):</strong>{' '}
          {resourceType === 'storage'
            ? 'Storage capacity is informational in this release. New uploads are not blocked, and existing files remain accessible.'
            : `${overCount} seats over your plan. Existing students and teachers retain full access to active classes and records. Capacity is informational and new enrollments are not blocked while subscription-wide enforcement is disabled (plan upgrade recommended).`}
          <div style={{ fontSize: 11, marginTop: 3 }}>
            No automatic charges or data deletions will ever occur.
          </div>
        </div>
      )}

      {!isOver && isExhausted && (
        <div style={{
          fontSize: 11.5,
          color: amberTone,
          background: 'rgba(217, 119, 6, 0.08)',
          border: '1px solid rgba(217, 119, 6, 0.25)',
          borderRadius: 8,
          padding: '8px 12px',
          marginTop: 6,
          lineHeight: 1.4,
        }}>
          <strong>Resource limit reached (100%):</strong>{' '}
          {resourceType === 'seats'
            ? 'Existing students and teachers retain full access to active classes and records. Capacity is informational and new enrollments are not blocked while subscription-wide enforcement is disabled (plan upgrade recommended).'
            : resourceType === 'ai'
              ? 'Non-AI academic features (grading, attendance, lesson plans, rosters) remain fully usable.'
              : 'Storage capacity is informational in this release. New uploads are not blocked, and existing files remain accessible.'}
          <div style={{ fontSize: 11, marginTop: 3 }}>
            No automatic charges or data deletions will ever occur.
          </div>
        </div>
      )}
    </div>
  )
}

function PlanCard({ ownerId, sub, usage, resourceUsage }) {
  const storageBytes = (sub.limits?.storage_gb ?? 0) * GB
  return (
    <section style={{ ...card, padding: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            style={{ width: 44, height: 44, borderRadius: 12, background: 'rgba(14,42,92,0.07)', border: `1px solid ${line}`, display: 'grid', placeItems: 'center', flexShrink: 0 }}
          >
            <School className="w-5 h-5" style={{ color: navy }} />
          </span>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em',
                          textTransform: 'uppercase', color: muted }}>
              {sub.type === 'institution' ? 'Institution subscription' : 'Solo teacher subscription'}
            </div>
            <h2 style={{ ...serif, fontSize: 24, color: ink, margin: '4px 0 2px' }}>
              {sub.name || sub.school_name || ownerId}
            </h2>
            {sub.status === 'trial' && (
              <SubscriptionExpiry label="Trial ends" expiresAt={sub.trial_ends_at} />
            )}
            {sub.status === 'active' && (
              <SubscriptionExpiry label="Paid through" expiresAt={sub.paid_through} />
            )}
            {sub.status === 'active' && sub.paid_through && (
              <div style={{ fontSize: 12, color: faint, marginTop: 3 }}>
                Early renewal preserves remaining days.
              </div>
            )}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <span style={{
            fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase',
            color: sub.status === 'active' ? green : red,
            background: sub.status === 'active' ? 'rgba(31,138,91,0.10)' : 'rgba(192,57,43,0.08)',
            borderRadius: 20, padding: '3px 10px',
          }}>
            {sub.status}
          </span>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 18, gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))',
                    marginTop: 22 }}>
        <Meter label="Teacher Seats" used={usage.teachers.used} total={usage.teachers.seats}
               over={usage.teachers.over} resourceType="seats" />
        <Meter label="Student Seats" used={usage.students.used} total={usage.students.seats}
               over={usage.students.over} resourceType="seats" />
        <StorageMeter limitBytes={storageBytes} resourceUsage={resourceUsage} />
      </div>

      {/* Administrator-level resource summary and allowances */}
      <div style={{
        marginTop: 20,
        padding: 16,
        background: 'rgba(14,42,92,0.03)',
        border: `1px solid ${line}`,
        borderRadius: 10,
      }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: navy, marginBottom: 10 }}>
          Resource allowances &amp; policy
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12, fontSize: 12.5, color: ink }}>
          <div>
            <div style={{ color: muted, fontSize: 11.5, marginBottom: 2 }}>School-wide AI Credits</div>
            <span>
              {resourceUsage?.ai_credits?.status === 'available_estimated' && (resourceUsage?.ai_credits?.remaining ?? 0) <= 0
                ? '0 credits remaining (Exhausted)'
                : resourceUsage?.ai_credits?.granted
                  ? `${Number(resourceUsage.ai_credits.remaining ?? resourceUsage.ai_credits.granted).toLocaleString()} credits available`
                  : 'Not included in your plan. Standard daily AI limits apply.'}
            </span>
          </div>
          <div>
            <div style={{ color: muted, fontSize: 11.5, marginBottom: 2 }}>Teacher Daily Generations</div>
            <span>200 AI generations per day</span>
          </div>
          <div>
            <div style={{ color: muted, fontSize: 11.5, marginBottom: 2 }}>Student-Protected Credit Pool</div>
            <span>
              {resourceUsage?.ai_credits?.pools?.student?.status !== 'available_estimated'
                ? 'Coming soon'
                : resourceUsage.ai_credits.pools.student.remaining <= 0
                  ? '0 credits remaining (Exhausted)'
                  : `${Number(resourceUsage.ai_credits.pools.student.remaining).toLocaleString()} protected`}
            </span>
          </div>
          <div>
            <div style={{ color: muted, fontSize: 11.5, marginBottom: 2 }}>Teacher &amp; Student Usage</div>
            <span>
              {resourceUsage?.ai_credits?.teacher_used != null
                ? `Teachers: ${resourceUsage.ai_credits.teacher_used}, Students: ${resourceUsage.ai_credits.student_used}`
                : 'Not tracked school-wide. Each user has their own daily limit.'}
            </span>
          </div>
        </div>

        <details
          open={Boolean(usage.teachers.over || usage.students.over)}
          style={{ marginTop: 14, borderTop: `1px solid ${line}`, paddingTop: 10 }}
        >
          <summary style={{ fontSize: 12, fontWeight: 600, color: navy, cursor: 'pointer', userSelect: 'none' }}>
            How Limits Work
          </summary>
          <div style={{ fontSize: 12, color: muted, lineHeight: 1.55, marginTop: 8 }}>
            <p style={{ margin: '0 0 6px' }}>
              <strong>Going over your limit won&apos;t lock anyone out or delete data.</strong>
            </p>
            <p style={{ margin: '0 0 6px' }}>
              At capacity, existing students and teachers retain full access to active classes and academic records. Capacity is informational and new enrollments are not blocked while subscription-wide enforcement is disabled.
            </p>
            <p style={{ margin: '0 0 6px' }}>
              At AI limits, non-AI academic features (gradebooks, rosters, attendance) remain fully operational.
            </p>
            <p style={{ margin: 0 }}>
              No automatic charges or data deletions will ever occur.
            </p>
          </div>
        </details>
      </div>

    </section>
  )
}

// Exported alongside the component below for the same reason
// teacher/account.jsx exports its own: a test locking "no banner names the
// vendor" without driving a real poll through the effect.
export const SEAT_CHECKOUT_BANNER = {
  checking: { bg: 'rgba(14,42,92,0.05)', border: line, color: muted, text: 'Checking your payment…' },
  paid: { bg: 'rgba(31,138,91,0.10)', border: 'rgba(31,138,91,0.3)', color: green, text: 'Payment received — your new seats are now available.' },
  unconfirmed: {
    bg: 'rgba(245,197,24,0.14)', border: 'rgba(245,197,24,0.4)', color: '#8A6D00',
    text: 'The payment provider has not confirmed this payment, so your plan or seats have not been activated. Check its payment status before starting another checkout.',
  },
  attempt_failed: { bg: 'rgba(245,197,24,0.14)', border: 'rgba(245,197,24,0.4)', color: '#8A6D00', text: 'The provider reported a failed attempt. The checkout may still be retryable; payment has not been confirmed.' },
  expired: { bg: 'rgba(14,42,92,0.05)', border: line, color: muted, text: 'The payment provider reports that this checkout session expired. Start a new checkout if you still want to continue.' },
  unverified_return: { bg: 'rgba(245,197,24,0.14)', border: 'rgba(245,197,24,0.4)', color: '#8A6D00', text: 'This page was returned from checkout, but no payment reference was provided. Payment status is unverified.' },
}

function SeatCheckoutBanner({ state, receipt, dismiss }) {
  if (!state) return null
  const balancePaid = state === 'paid' && receipt?.kind === 'installment_balance'
  const yearPaid = state === 'paid' && receipt?.kind === 'subscription'
  const s = balancePaid
    ? { ...SEAT_CHECKOUT_BANNER.paid, text: 'Payment received — the remaining balance is paid. Nothing more is due this term.' }
    : yearPaid
      ? { ...SEAT_CHECKOUT_BANNER.paid, text: 'Payment received — your school year is paid and the dashboard is unlocked.' }
      : SEAT_CHECKOUT_BANNER[state]
  const seatsLine = state === 'paid' && !balancePaid && !yearPaid && receipt?.newLimits
    ? `Your school now has ${receipt.newLimits.teacher_seats} teacher seats and `
      + `${receipt.newLimits.student_seats} student seats.`
    : null
  const receiptLine = balancePaid
    ? (receipt.receiptSentTo ? `A receipt was sent to ${receipt.receiptSentTo}.` : 'We could not send the receipt.')
    : null
  return (
    <div style={{
      background: s.bg, border: `1px solid ${s.border}`, borderRadius: 12, padding: '12px 16px',
      marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
    }}>
      <span style={{ fontSize: 13.5, color: s.color, fontWeight: 600 }}>
        {s.text}
        {seatsLine && <span style={{ display: 'block', fontWeight: 400, marginTop: 3 }}>{seatsLine}</span>}
        {receiptLine && <span style={{ display: 'block', fontWeight: 400, marginTop: 3 }}>{receiptLine}</span>}
      </span>
      {state !== 'checking' && (
        <button
          type="button"
          onClick={dismiss}
          style={{ background: 'none', border: 'none', color: s.color, fontWeight: 700, cursor: 'pointer', fontSize: 13, padding: 0 }}
        >
          Dismiss
        </button>
      )}
    </div>
  )
}

/**
 * An approved school that has not paid for its year (T-82 Option C) pays
 * here, from its own dashboard (owner, 2026-12-10) -- the rest of the admin
 * console stays greyed out until it does. The seats and the payment option
 * chosen at registration can still be changed here first (owner, 2026-12-06).
 * A gateway checkout returns to /admin?tab=subscription, where
 * useCheckoutReturn confirms it; an in-app payment shows "Payment Confirmed"
 * at once, and the tab's re-read unlocks the console without signing out.
 */
function PayForYearCard({ ownerId, subscription, onPaid }) {
  const qc = useQueryClient()
  async function saveOption(paymentOption) {
    await updateInitialSetup(ownerId, { paymentOption })
    qc.invalidateQueries({ queryKey: ['subscription', ownerId] })
  }
  const mut = useMutation({
    mutationFn: async ({ pricingVersion, totalPhp, termsVersion, paymentOption }) => {
      let termsAcceptanceId
      if (termsVersion) {
        const record = await recordTermsAcceptance(ownerId, { termsVersion })
        termsAcceptanceId = record.acceptance_id
      }
      return startCheckout(ownerId, {
        quoteReviewed: true,
        pricingVersion,
        quoteTotalPhp: totalPhp,
        termsVersion,
        termsAcceptanceId,
        paymentOption,
      })
    },
    // A refusal is shown inside the confirm popup (SubscriptionQuoteReview).
    onSuccess: (res) => followPayment(res, (answer) => onPaid({ ...answer.payment, reference: answer.reference })),
  })
  return (
    <section style={{ ...card, padding: '18px 20px', borderColor: 'rgba(245,197,24,0.55)' }}>
      <CardHead
        icon={<School className="w-5 h-5" style={{ color: goldDeep }} />}
        tint="rgba(245,197,24,0.15)"
        title="Pay for This School Year"
        sub="Your school is approved. Paying for the year unlocks the dashboard for you and every teacher and student you add."
      />
      <SeatsCard schoolId={ownerId} subscription={subscription} disabled={mut.isPending} />
      <div style={{ marginTop: 16 }}>
        <SubscriptionQuoteReview
          ownerId={ownerId}
          disabled={mut.isPending}
          initialOption={subscription?.selected_payment_option}
          onOptionChange={saveOption}
          onContinue={(quote, paymentOption) => mut.mutateAsync({
            pricingVersion: quote.pricing_version,
            totalPhp: quote.total_contract_php,
            termsVersion: quote.terms?.available ? quote.terms.version : undefined,
            paymentOption,
          })}
        />
      </div>
    </section>
  )
}

/**
 * Add teacher and/or student seats to an already-active institution plan,
 * mid-year. Increase-only: the inputs are floored at what the school already
 * has, and the backend refuses a decrease with the same "handled by
 * ActivKlass support" wording `change_plan` already uses for a full plan
 * change -- so `PlanChangeNotice` above picks it up and renders the mailto
 * link without any new detection logic here.
 */
function SeatIncreaseCard({ ownerId, sub, onPaid }) {
  const curTeacher = sub.limits?.teacher_seats ?? 0
  const curStudent = sub.limits?.student_seats ?? 0
  const [teacherSeats, setTeacherSeats] = useState(String(curTeacher))
  const [studentSeats, setStudentSeats] = useState(String(curStudent))
  const [error, setError] = useState('')

  const mut = useMutation({
    mutationFn: ({ teacherSeats: t, studentSeats: s, amount, pricingVersion, termsVersion, termsAcceptanceId }) => startSeatIncreaseCheckout(ownerId, {
      teacherSeats: t, studentSeats: s, quoteTotalPhp: amount, pricingVersion, termsVersion, termsAcceptanceId,
    }),
    // No gateway since 2026-12-06: the seats are added once the popup's Pay is
    // pressed, and the tab shows "Payment Confirmed".
    onSuccess: (res) => followPayment(res, (answer) => onPaid(answer.payment)),
    onError: (e) => setError(e.message),
  })

  async function submit() {
    setError('')
    const t = Number.parseInt(teacherSeats, 10)
    const s = Number.parseInt(studentSeats, 10)
    const next = await confirmSeatIncrease({
      ownerId,
      current: { teacherSeats: curTeacher, studentSeats: curStudent },
      next: { teacherSeats: t, studentSeats: s },
      ownerPhrase: 'what your school already has',
      onError: setError,
    })
    if (next) mut.mutate(next)
  }

  return (
    <section style={{ ...card, padding: 22 }}>
      <CardHead
        icon={<Layers className="w-5 h-5" style={{ color: goldDeep }} />}
        tint="rgba(245,197,24,0.15)"
        title="Add Seats"
        sub="Seats can only be increased here — to reduce seats, contact ActivKlass support. New seats are billed only for the months left until your plan renews, and renew on that same date. They're available as soon as you confirm the payment."
        style={{ marginBottom: 16 }}
      />
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <label style={{ fontSize: 12.5, fontWeight: 600, color: ink, display: 'block', marginBottom: 5 }}>
            Teacher Seats
          </label>
          <input
            type="number" min={curTeacher} step={1} value={teacherSeats}
            onChange={(e) => setTeacherSeats(e.target.value)}
            aria-label="New teacher seat total"
            style={{ ...field, width: 110 }}
          />
        </div>
        <div>
          <label style={{ fontSize: 12.5, fontWeight: 600, color: ink, display: 'block', marginBottom: 5 }}>
            Student Seats
          </label>
          <input
            type="number" min={curStudent} step={1} value={studentSeats}
            onChange={(e) => setStudentSeats(e.target.value)}
            aria-label="New student seat total"
            style={{ ...field, width: 110 }}
          />
        </div>
        <Button disabled={mut.isPending} onClick={submit} style={{ ...btnKey, height: 46 }}>
          {!mut.isPending && <Plus className="w-4 h-4" />}
          {mut.isPending ? 'Confirming payment…' : 'Add Seats'}
        </Button>
      </div>
      {error && <div style={{ marginTop: 14 }}><PlanChangeNotice error={error} /></div>}
    </section>
  )
}

function StorageMeter({ limitBytes, resourceUsage }) {
  const storage = resourceUsage?.storage
  const schoolStorageUsed = storage?.bytes ?? storage?.used_bytes
  if (typeof schoolStorageUsed === 'number' && ['available', 'attributed', 'available_estimated'].includes(storage?.status)) {
    return (
      <Meter
        label="Storage"
        used={schoolStorageUsed}
        total={limitBytes}
        resourceType="storage"
        formatValue={formatDecimalBytes}
      />
    )
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: ink }}>Storage</span>
        <span style={{ fontSize: 13, color: ink, fontWeight: 600 }}>
          {formatDecimalBytes(limitBytes)} capacity
        </span>
      </div>
      <div style={{ fontSize: 12, color: muted, lineHeight: 1.45, marginTop: 4 }}>
        Upload limit: 5–25 MB per file · Usage not tracked school-wide
      </div>
    </div>
  )
}

/**
 * Offer a seat on this school's plan to a teacher who pays for their own.
 *
 * Invite, never assign. The teacher accepts on their own Account page and only
 * then does their school_id move -- see api/institution.py for why the
 * handshake matters (RA 10173, and teachers who work at two schools).
 *
 * Accepting moves BILLING only. Their classes, students and records stay
 * theirs, and this panel says so, because "add to school" reads like it would
 * hand the school their records and it does not.
 */
function TeacherSeatsCard({ onChanged }) {
  const qc = useQueryClient()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const { data, isLoading, isError } = useQuery({
    queryKey: ['institution-invites'],
    queryFn: fetchSchoolInvites,
    retry: false,
  })

  const done = (message) => {
    setError('')
    setNote(message ?? '')
    qc.invalidateQueries({ queryKey: ['institution-invites'] })
    onChanged?.()
  }
  const fail = (e) => { setNote(''); setError(e.message) }

  const invite = useMutation({
    mutationFn: () => inviteTeacher(email.trim()),
    onSuccess: () => { setEmail(''); done('Invitation sent. It appears on their Account page.') },
    onError: fail,
  })
  const revoke = useMutation({ mutationFn: revokeInvite, onSuccess: () => done(), onError: fail })
  const release = useMutation({ mutationFn: releaseMember, onSuccess: () => done(), onError: fail })
  const busy = invite.isPending || revoke.isPending || release.isPending

  // Accepted invites are the school's current teachers; the rest are outstanding
  // offers. Splitting them is what makes "who can I release" answerable.
  const invites = data?.invites ?? []
  const accepted = invites.filter((i) => i.status === 'accepted')
  const pending = invites.filter((i) => i.status === 'pending')

  return (
    <section style={{ ...card, padding: 22 }}>
      <CardHead
        icon={<GraduationCap className="w-5 h-5" style={{ color: blueText }} />}
        tint="rgba(63,169,245,0.13)"
        title="Teachers Included in Your Plan"
        sub="Invite a teacher who currently pays for their own ActivKlass plan. When they accept, their subscription stops and they take one of your teacher seats. Their classes, students and records are not transferred — this moves billing only."
        style={{ marginBottom: 16 }}
      />

      <form
        onSubmit={(e) => { e.preventDefault(); invite.mutate() }}
        style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}
      >
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="teacher@example.com"
          aria-label="Teacher email"
          style={{ ...field, flex: '1 1 240px', minWidth: 0 }}
        />
        <Button type="submit" disabled={busy || !email.trim()} style={btnKey}>
          {!invite.isPending && <Send className="w-4 h-4" />}
          {invite.isPending ? 'Sending…' : 'Send Invitation'}
        </Button>
      </form>

      {isLoading && <p style={{ fontSize: 12.5, color: faint, marginTop: 14 }}>Loading invitations…</p>}
      {isError && <p style={{ fontSize: 12.5, color: faint, marginTop: 14 }}>Invitations unavailable.</p>}

      {pending.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: ink, marginBottom: 8 }}>
            Waiting for the teacher to accept
          </div>
          {pending.map((i) => (
            <div key={i.id} style={rowStyle}>
              <div>
                <div style={{ fontSize: 13.5, color: ink }}>{i.first_name} {i.last_name}</div>
                <div style={{ fontSize: 12.5, color: faint }}>{i.email}</div>
              </div>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  if (await confirmDialog({
                    title: 'Withdraw This Invitation?',
                    message: `${i.email} will no longer be able to accept it. You can invite them again later.`,
                    confirmLabel: 'Withdraw',
                  })) revoke.mutate(i.id)
                }}
              >
                Withdraw
              </Button>
            </div>
          ))}
        </div>
      )}

      {accepted.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: ink, marginBottom: 8 }}>
            On Your Plan
          </div>
          {accepted.map((i) => (
            <div key={i.id} style={rowStyle}>
              <div>
                <div style={{ fontSize: 13.5, color: ink }}>{i.first_name} {i.last_name}</div>
                <div style={{ fontSize: 12.5, color: faint }}>{i.email}</div>
              </div>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  if (await confirmDialog({
                    title: `Release ${i.first_name || i.email}?`,
                    message:
                      'They give up their seat on your plan and their own subscription is reactivated '
                      + 'exactly as it was. Their classes and records are unaffected.',
                    confirmLabel: 'Release',
                    tone: 'danger',
                  })) release.mutate(i.teacher_id)
                }}
              >
                Release
              </Button>
            </div>
          ))}
        </div>
      )}

      {note && <div style={{ marginTop: 14 }}><Notice tone="success">{note}</Notice></div>}
      {error && <div style={{ marginTop: 14 }}><Notice>{error}</Notice></div>}
    </section>
  )
}

const rowStyle = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
  flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${line}`,
}

/** Subscription Management: View Status, View Storage Usage, Upgrade/Downgrade. */
export default function SubscriptionTab() {
  const qc = useQueryClient()
  const { data: plansRes } = useQuery({ queryKey: ['subscription-plans'], queryFn: fetchPlans })
  const { data: mine, isLoading: resolving, isError: resolveFailed, error: resolveError } = useQuery({
    queryKey: ['subscription-owner'],
    queryFn: fetchMyOwnerId,
    retry: false,
  })
  const ownerId = mine?.owner_id
  const checkout = useCheckoutReturn(ownerId)
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['subscription', ownerId],
    queryFn: () => fetchSubscription(ownerId),
    enabled: !!ownerId,
    retry: false,
  })

  // Once paid, the server flips schools/{id}'s status mirror to active; re-read
  // it so the admin console unlocks now rather than at the next sign-in.
  const { school, isSuperAdmin, refreshProfile } = useAuth()
  const subStatus = data?.subscription?.status
  const lockedInAuth = schoolApprovedUnpaid(school, isSuperAdmin)
  useEffect(() => {
    if (lockedInAuth && subStatus && subStatus !== 'approved_unpaid') refreshProfile()
  }, [lockedInAuth, subStatus, refreshProfile])

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['subscription'] })
    qc.invalidateQueries({ queryKey: ['admin-storage'] })
  }

  // "Payment Confirmed" for a seat increase or the 50% balance. Held here, not
  // in the card that paid: the balance panel disappears once nothing is owed.
  const [paid, setPaid] = useState(null)
  function showPaid(payment) {
    setPaid(payment)
    qc.invalidateQueries({ queryKey: ['subscription'] })
    qc.invalidateQueries({ queryKey: ['subscription-quote'] })
  }

  if (resolving) return <p style={{ color: faint }}>Loading subscription…</p>
  if (resolveFailed) {
    return (
      <Notice>
        {resolveError?.message
          ?? 'Could not work out which subscription applies to your account.'}
      </Notice>
    )
  }
  if (isLoading) return <p style={{ color: faint }}>Loading subscription…</p>
  if (isError) {
    return (
      <Notice>
        {error?.status === 404
          ? `No subscription record for ${ownerId} yet. Run seed_subscriptions.py in the backend to create one.`
          : error?.message ?? 'Could not load the subscription.'}
      </Notice>
    )
  }

  const { subscription, usage } = data
  const plans = plansRes?.plans

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      <SeatCheckoutBanner {...checkout} />

      {subscription.status === 'approved_unpaid' && (
        <PayForYearCard ownerId={ownerId} subscription={subscription} onPaid={showPaid} payButtonStyle={btnKey} payButtonIcon={<Check className="w-4 h-4" />} />
      )}

      <InstallmentStatus ownerId={ownerId} subscription={subscription} installment={data.installment} onPaid={showPaid} />
      <PaymentSuccessModal open={Boolean(paid)} payment={paid} onConfirm={() => setPaid(null)} />

      <PlanCard ownerId={ownerId} sub={subscription} usage={usage} resourceUsage={data?.resource_usage} />

      {/* Add Seats on the left, Teachers Included on the right, stretched to one height. auto-fit
          collapses the empty track, so when Add Seats is not shown (not an
          active institution) the other card still takes the full width, and
          on a narrow screen they stack. */}
      <div style={{ display: 'grid', gap: 22, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))', alignItems: 'stretch' }}>
        {subscription.type === 'institution' && subscription.status === 'active' && (
          <SeatIncreaseCard ownerId={ownerId} sub={subscription} onPaid={showPaid} />
        )}

        <TeacherSeatsCard onChanged={refresh} />
      </div>

      {plans && !data.installment && (
        <section style={{ ...card, overflow: 'hidden' }}>
          <div style={{ padding: '18px 20px', borderBottom: `1px solid ${line}` }}>
            <CardHead
              icon={<Layers className="w-5 h-5" style={{ color: goldDeep }} />}
              tint="rgba(245,197,24,0.15)"
              title="Available Plans"
              sub="Seat counts are limits, not reservations — usage is measured live from the user list. Nothing is blocked when a limit is passed."
            />
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
              <thead>
                <tr style={{ background: 'rgba(14,42,92,0.03)' }}>
                  {['Type', 'Plan', 'Teacher Seats', 'Student Seats', 'Storage'].map((h, i) => (
                    <th key={h} style={{ ...th, color: muted, textAlign: i >= 2 ? 'right' : 'left' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(plans).flatMap(([type, catalogue]) =>
                  Object.entries(catalogue).map(([name, l]) => {
                    const current = type === subscription.type && name === subscription.plan
                    return (
                      <tr key={`${type}-${name}`} style={{
                        borderTop: `1px solid ${line}`,
                        background: current ? 'rgba(245,197,24,0.10)' : undefined,
                      }}>
                        <td style={{ padding: '10px 14px', fontSize: 13, color: muted, textTransform: 'capitalize' }}>{type}</td>
                        <td style={{ padding: '10px 14px', fontSize: 13.5, fontWeight: 700, color: ink, textTransform: 'capitalize' }}>
                          {name}
                          {current && (
                            <span style={{ ...mono, fontSize: 11, color: navy, marginLeft: 8, textTransform: 'none' }}>Current</span>
                          )}
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontSize: 13.5 }}>{l.teacher_seats}</td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontSize: 13.5 }}>{l.student_seats}</td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontSize: 13.5 }}>{l.storage_gb} GB</td>
                      </tr>
                    )
                  }),
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
