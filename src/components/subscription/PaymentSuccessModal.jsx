import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import { Check } from '@/components/icons'
import { formatCentavos, formatDate, OPTION_LABEL } from '@/lib/subscriptionPayment'
import { ink, muted, navy, green, line } from '@/theme'

const SUBTITLE = {
  subscription: 'Your subscription is now active.',
  installment_balance: 'Your remaining balance is paid. Nothing more is due this term.',
  seat_increase: 'Your new seats are ready to use.',
}

function Row({ label, value, sub }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16, padding: '9px 0' }}>
      <dt style={{ margin: 0, color: muted, fontSize: 13 }}>
        {label}
        {sub ? <span style={{ display: 'block', fontSize: 12, marginTop: 2 }}>{sub}</span> : null}
      </dt>
      <dd style={{ margin: 0, color: ink, fontWeight: 700, fontSize: 14, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </dd>
    </div>
  )
}

/**
 * "Payment Confirmed" -- shown once the server has recorded and applied a
 * payment (since 2026-12-06 there is no payment gateway: Pay Now confirms in
 * the app). `payment` is the payment view the server answers with
 * (`_payment_view` in activklass-backend's subscriptions.py).
 *
 * `signOutAfter`: an approved school's first payment opens the school, and
 * the admin's session still holds the old "approved, not paid" school, so
 * Confirm signs them out and they sign in again to their dashboard. Nothing
 * else needs that: the popup just closes and the page refreshes its data.
 */
export default function PaymentSuccessModal({ open, payment, signOutAfter = false, busy = false, onConfirm }) {
  if (!payment) return null
  const kind = payment.kind || 'subscription'
  const amount = Number.isInteger(payment.amount_centavos)
    ? formatCentavos(payment.amount_centavos)
    : Number.isFinite(payment.amount_php) ? `₱${payment.amount_php.toLocaleString('en-PH')}` : '—'
  const remaining = kind === 'subscription' ? payment.remaining_balance_centavos || 0 : 0
  const limits = payment.new_limits
  return (
    <Modal
      open={open}
      onClose={signOutAfter || busy ? undefined : onConfirm}
      closeOnBackdrop={false}
      title="Payment Confirmed"
      subtitle={SUBTITLE[kind] ?? SUBTITLE.subscription}
      size="md"
      footer={(
        <Button onClick={onConfirm} disabled={busy}>
          {busy ? 'Signing out…' : signOutAfter ? 'Confirm' : 'Done'}
        </Button>
      )}
    >
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14 }}>
        <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 44, height: 44, flexShrink: 0, borderRadius: '50%', background: 'rgba(31,138,91,0.12)', color: green }}>
          <Check className="h-6 w-6" />
        </span>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Amount Paid</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: navy, fontVariantNumeric: 'tabular-nums' }}>{amount}</div>
        </div>
      </div>
      <dl className="divide-y divide-[rgba(14,42,92,0.08)]" style={{ margin: 0, borderTop: `1px solid ${line}` }}>
        {kind === 'subscription' && payment.payment_option ? (
          <Row label="Payment Option" value={OPTION_LABEL[payment.payment_option] ?? payment.payment_option} />
        ) : null}
        {remaining > 0 ? (
          <Row
            label="Remaining Balance"
            sub={Number.isFinite(payment.balance_due_at) ? `Due ${formatDate(payment.balance_due_at)}` : 'Due 30 days from today'}
            value={formatCentavos(remaining)}
          />
        ) : null}
        {kind === 'seat_increase' && limits ? (
          <Row
            label="Your Seats Now"
            value={limits.teacher_seats > 1
              ? `${limits.teacher_seats.toLocaleString('en-PH')} teachers · ${limits.student_seats.toLocaleString('en-PH')} students`
              : `${(limits.student_seats ?? 0).toLocaleString('en-PH')} students`}
          />
        ) : null}
        {payment.reference ? <Row label="Reference" value={<span style={{ fontWeight: 600, fontSize: 12.5 }}>{payment.reference}</span>} /> : null}
      </dl>
      <p style={{ margin: '14px 0 0', fontSize: 13, color: muted, lineHeight: 1.55 }}>
        {payment.receipt_sent_to
          ? `A receipt was sent to ${payment.receipt_sent_to}.`
          : payment.receipt_failed
            ? 'We could not email the receipt. Your payment is still recorded.'
            : 'Your payment is recorded.'}
        {' '}This is a test payment. No real money was charged.
      </p>
      {signOutAfter ? (
        <p style={{ margin: '12px 0 0', fontSize: 13.5, color: ink, fontWeight: 600, lineHeight: 1.55 }}>
          Click Confirm to sign out, then sign in again to open your dashboard.
        </p>
      ) : null}
    </Modal>
  )
}
